import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import research from "../config/research.json" with { type: "json" };
import { checkBadInputs } from "./bad-inputs-demo.ts";
import { PipelineError } from "./db.ts";
import { runPipeline } from "./pipeline.ts";
import { runQuery, type Operator } from "./query.ts";

// The whole demo in one run: the research question on a data folder, then the bad inputs.
const work = mkdtempSync(join(tmpdir(), "demo-run-"));
try {
  const { values } = parseArgs({ options: { data: { type: "string" } } });
  if (!values.data) throw new PipelineError("Usage: npm run demo -- --data <folder>");
  const outDir = join(work, "out");

  console.log("1. Pipeline: every row is clean, rejected or removed");
  console.table(await runPipeline({ dataDir: values.data, outDir, vaultDir: join(work, "vault") }));

  console.log("2. Research question (config/research.json)");
  const answer = await runQuery(join(outDir, "clean.duckdb"),
    { type: "cohort", ...research, operator: research.operator as Operator });
  console.log(JSON.stringify(answer));

  console.log("3. Bad inputs from tests/bad_inputs");
  const checks = await checkBadInputs();
  console.table(checks);
  if (checks.some((c) => !c.passed)) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof PipelineError ? error.message : "The demo could not run");
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
