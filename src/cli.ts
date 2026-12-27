import { join } from "node:path";
import { parseArgs } from "node:util";
import research from "../config/research.json" with { type: "json" };
import { PipelineError } from "./db.ts";
import { runPipeline } from "./pipeline.ts";
import { runQuery, type Operator } from "./query.ts";

const USAGE = "Usage: npm run pipeline -- --data <folder> --out <folder> [--vault <folder>]";

try {
  const { values } = parseArgs({ options: { data: { type: "string" }, out: { type: "string" }, vault: { type: "string", default: "vault" } } });
  if (!values.data || !values.out) throw new PipelineError(USAGE);
  const rows = await runPipeline({ dataDir: values.data, outDir: values.out, vaultDir: values.vault });
  console.table(rows);
  console.log(`Wrote clean.duckdb, reject_log.csv and rules_report.md to ${values.out}`);

  const answer = await runQuery(join(values.out, "clean.duckdb"),
    { type: "cohort", ...research, operator: research.operator as Operator });
  console.log("Research question (config/research.json):", JSON.stringify(answer));
} catch (error) {
  // Other errors may quote data values, so only their type is printed.
  console.error(error instanceof PipelineError
    ? error.message
    : `Unexpected ${error instanceof Error ? error.constructor.name : "error"}. ${USAGE}`);
  process.exitCode = 1;
}
