import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runPipeline } from "./pipeline.ts";
import { runQuery, type Query } from "./query.ts";

export interface Check { id: string; input: string; expected: string; passed: boolean }

/** Runs the pipeline on tests/bad_inputs and checks each of the six cases. */
export async function checkBadInputs(): Promise<Check[]> {
  const work = mkdtempSync(join(tmpdir(), "demo-"));
  try {
    const outDir = join(work, "out");
    await runPipeline({
      dataDir: fileURLToPath(new URL("../tests/bad_inputs", import.meta.url)),
      outDir, vaultDir: join(work, "vault"), today: "2026-12-27",
    });
    const log = readFileSync(join(outDir, "reject_log.csv"), "utf8").split("\n");
    const has = (line: string) => log.includes(line);
    const cohort: Query = { type: "cohort", diagnosis: "44054006", drug: "metformin", minAge: 18,
      lab: "4548-4", operator: "gt", value: 9 };
    const isolating = await runQuery(join(outDir, "clean.duckdb"), cohort);
    return [
      { id: "T1", input: "HbA1c 53 mmol/mol", expected: "converted to % and logged", passed: has("observations,1,VALUE,R15,fixed,value") },
      { id: "T2", input: "HbA1c in mg/dL", expected: "rejected (R16)", passed: has("observations,2,,R16,rejected,row") },
      { id: "T3", input: "Date 2021-02-30", expected: "rejected (R02)", passed: has("conditions,12,,R02,rejected,row") },
      { id: "T4", input: "Unknown patient", expected: "rejected (R08)", passed: has("conditions,13,,R08,rejected,row") },
      { id: "T5", input: "Query isolating 1 patient", expected: "refused", passed: isolating.status === "refused" },
      { id: "T6", input: "Metformin STOP before START", expected: "STOP cleared and flagged (R05)", passed: has("medications,12,STOP,R05,flagged,value") },
    ];
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const checks = await checkBadInputs();
  console.table(checks);
  if (checks.some((c) => !c.passed)) process.exitCode = 1;
}
