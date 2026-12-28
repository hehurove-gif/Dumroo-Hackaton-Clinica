import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FILES, type FileName } from "./config.ts";
import { type Db, PipelineError, lit } from "./db.ts";

/** [id, what it does, action, why]. */
const RULES: [string, string, string, string][] = [
  ["R00", "Malformed CSV record", "rejected", "Columns cannot be matched safely, so no value is guessed"],
  ["R01", "Timestamp reduced to the calendar date as written", "fixed", "Comparisons are by calendar day; the written day is kept, with no time zone conversion"],
  ["R02", "Unreadable or impossible date", "rejected", "A date that cannot exist cannot be ordered against other events"],
  ["R03", "Date in the future or before birth", "rejected", "Such an event cannot have happened"],
  ["R04", "Event after death", "flagged", "Some records are written after death; dropping them would lose real history"],
  ["R05", "STOP before START, or death before birth: end date set to NULL", "flagged", "The start date is still usable; only the contradictory end date is dropped"],
  ["R06", "Empty STOP or DEATHDATE (active or alive)", "NULL", "Blank means ongoing or alive, which is normal"],
  ["R07", "Empty patient, code or date", "rejected", "Without patient, code and date a row cannot be counted"],
  ["R08", "Unknown patient", "rejected", "Every record must belong to a known patient"],
  ["R09", "Exact duplicate row", "removed", "An identical row adds no information and would inflate counts"],
  ["R10", "Same key, different content", "flagged, kept", "Nothing shows which row is wrong, and patient counts do not double count"],
  ["R11", "Unit [iU]/L renamed to U/L", "fixed", "Same unit, different spelling"],
  ["R12", "10834-0 labelled g/L with g/dL values: relabelled", "flagged", "Values match the g/dL range, so only the label is wrong"],
  ["R13", "10834-0 real g/L values divided by 10", "fixed", "Values that large are real g/L"],
  ["R14", "33914-3 mL/min unified to mL/min/{1.73_m2} (assumption)", "flagged", "eGFR is defined per 1.73 m2; treating mL/min as the same is an assumption"],
  ["R15", "HbA1c mmol/mol converted to %", "fixed", "Standard IFCC to NGSP conversion, so thresholds in % apply"],
  ["R16", "Unknown or minority unit for a lab", "rejected", "Converting without a known factor would invent values"],
  ["R17", "Numeric value empty or not a number", "rejected", "A numeric result without a number cannot be compared"],
  ["R18", "Impossible HbA1c value", "rejected", "Outside 0 to 20% is not a physiological HbA1c"],
  ["R19", "HbA1c below 4%", "flagged", "Unusual but possible, so it is kept and marked"],
  ["R20", "Empty unit on a text observation", "allowed", "Text answers have no unit"],
  ["R21", "Empty ENCOUNTER", "NULL, kept", "The visit link is not needed to count patients"],
  ["R22", "Patient with an empty optional field", "NULL, kept", "Optional identity fields are not used by any query"],
  ["R23", "Repeated patient Id with different data", "all rejected", "Two different people behind one Id cannot be told apart"],
  ["R24", "Unreadable STOP or DEATHDATE: set to NULL", "flagged", "Keep the event; only the unreadable end date is unknown"],
  ["R25", "Text answer not published (can hold social or identifying details)", "value removed", "Queries use numbers only, so publishing text adds risk and no value"],
  ["R26", "Code with spaces, symbols or more than 20 characters", "rejected", "Free text in a code column could carry identities"],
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
    `| Rule | What it does | Why | Action | ${FILES.join(" | ")} |`, `|---|---|---|---|${"---|".repeat(FILES.length)}`,
    ...RULES.map(([id, what, action, why]) => `| ${id} | ${what} | ${why} | ${action} | ${FILES.map((f) => n(f, id)).join(" | ")} |`), "",
    "## Drug codes not resolved by the lookup table", "",
    ...(drugs.length
      ? ["| RxNorm | Ingredient | Source |", "|---|---|---|",
        ...drugs.map((d) => `| ${d.code} | ${d.ingredient ?? ""} | ${d.source} |`)]
      : ["None."]), "",
  ];
  writeFileSync(join(outDir, "rules_report.md"), lines.join("\n"));

  // Counts and rule texts only, for the dashboard: no record numbers and no values.
  const rules = RULES.map(([id, what, action, why]) => ({
    id, what, action, why, files: Object.fromEntries(FILES.map((f) => [f, n(f, id)])),
  }));
  const logged = await db.all<{ file: string; rule: string; action: string; scope: string; n: string }>(`
    SELECT file, rule, action, scope, count(*) AS n FROM reject_log GROUP BY ALL ORDER BY file, rule`);
  const log = logged.map((l) => ({ ...l, n: Number(l.n) }));
  writeFileSync(join(outDir, "summary.json"), JSON.stringify({ reconciliation: rows, rules, log }, null, 2));
}
