import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FILES, type FileName } from "./config.ts";
import { type Db, PipelineError, lit } from "./db.ts";

const RULES: [string, string, string][] = [
  ["R00", "Malformed CSV record", "rejected"],
  ["R01", "Timestamp reduced to the calendar date as written", "fixed"],
  ["R02", "Unreadable or impossible date", "rejected"],
  ["R03", "Date in the future or before birth", "rejected"],
  ["R04", "Event after death", "flagged"],
  ["R05", "STOP before START, or death before birth: end date set to NULL", "flagged"],
  ["R06", "Empty STOP or DEATHDATE (active or alive)", "NULL"],
  ["R07", "Empty patient, code or date", "rejected"],
  ["R08", "Unknown patient", "rejected"],
  ["R09", "Exact duplicate row", "removed"],
  ["R10", "Same key, different content", "flagged, kept"],
  ["R11", "Unit [iU]/L renamed to U/L", "fixed"],
  ["R12", "10834-0 labelled g/L with g/dL values: relabelled", "flagged"],
  ["R13", "10834-0 real g/L values divided by 10", "fixed"],
  ["R14", "33914-3 mL/min unified to mL/min/{1.73_m2} (assumption)", "flagged"],
  ["R15", "HbA1c mmol/mol converted to %", "fixed"],
  ["R16", "Unknown or minority unit for a lab", "rejected"],
  ["R17", "Numeric value empty or not a number", "rejected"],
  ["R18", "Impossible HbA1c value", "rejected"],
  ["R19", "HbA1c below 4%", "flagged"],
  ["R20", "Empty unit on a text observation", "allowed"],
  ["R21", "Empty ENCOUNTER", "NULL, kept"],
  ["R22", "Patient with an empty optional field", "NULL, kept"],
  ["R23", "Repeated patient Id with different data", "all rejected"],
  ["R24", "Unreadable STOP or DEATHDATE: set to NULL", "flagged"],
  ["R25", "Long free-text value not copied", "value removed"],
  ["R26", "Text value containing the patient's identity not copied", "value removed"],
  ["R27", "Code with spaces, symbols or more than 20 characters", "rejected"],
];

export interface Reconciliation {
  file: FileName; read: number; clean: number; rejected: number; removed: number;
}

/** read = clean + rejected + removed, or the run fails. */
export async function reconcile(db: Db, totals: Record<FileName, number>): Promise<Reconciliation[]> {
  const result: Reconciliation[] = [];
  for (const file of FILES) {
    const dropped = (action: string) => db.count(`SELECT count(*) AS n FROM reject_log
      WHERE file = ${lit(file)} AND scope = 'row' AND action = ${lit(action)}`);
    const row: Reconciliation = {
      file,
      read: totals[file],
      clean: await db.count(`SELECT count(*) AS n FROM clean_${file}`),
      rejected: await dropped("rejected"),
      removed: await dropped("removed"),
    };
    if (row.read !== row.clean + row.rejected + row.removed) {
      throw new PipelineError(`Reconciliation failed for ${file}: ${JSON.stringify(row)}`);
    }
    result.push(row);
  }
  return result;
}

export async function writeOutputs(db: Db, outDir: string, rows: Reconciliation[]): Promise<void> {
  await db.run(`COPY (SELECT file, row_num, nullif(column_name, '') AS column_name, rule, action, scope FROM reject_log
    ORDER BY file, row_num, rule) TO ${lit(join(outDir, "reject_log.csv"))} (HEADER)`);

  const counts = await db.all<{ file: string; rule: string; n: string }>(`
    SELECT file, rule, sum(n) AS n FROM (
      SELECT file, rule, count(*) AS n FROM reject_log GROUP BY ALL
      UNION ALL SELECT file, rule, n FROM rule_counts) GROUP BY file, rule`);
  const n = (file: string, rule: string) => Number(counts.find((c) => c.file === file && c.rule === rule)?.n ?? 0);

  const drugs = await db.all<{ code: string; ingredient: string | null; source: string }>(
    "SELECT code, ingredient, source FROM drug_ingredients WHERE source <> 'table' ORDER BY code, ingredient");

  const lines = [
    "# Rules report", "",
    "## Reconciliation", "",
    "| File | Read | Clean | Rejected | Removed |", "|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.file} | ${r.read} | ${r.clean} | ${r.rejected} | ${r.removed} |`), "",
    "## Rows affected per rule", "",
    `| Rule | What it does | Action | ${FILES.join(" | ")} |`, `|---|---|---|${"---|".repeat(FILES.length)}`,
    ...RULES.map(([id, what, action]) => `| ${id} | ${what} | ${action} | ${FILES.map((f) => n(f, id)).join(" | ")} |`), "",
    "## Drug codes not resolved by the lookup table", "",
    ...(drugs.length
      ? ["| RxNorm | Ingredient | Source |", "|---|---|---|",
        ...drugs.map((d) => `| ${d.code} | ${d.ingredient ?? ""} | ${d.source} |`)]
      : ["None."]), "",
  ];
  writeFileSync(join(outDir, "rules_report.md"), lines.join("\n"));

  // Row counts only, for the dashboard. The patients file is left out of the per-rule totals.
  const rules = RULES.map(([id, what]) => ({
    id, what, rows: FILES.filter((f) => f !== "patients").reduce((sum, f) => sum + n(f, id), 0),
  })).filter((r) => r.rows > 0);
  writeFileSync(join(outDir, "summary.json"), JSON.stringify({ reconciliation: rows, rules }, null, 2));
}
