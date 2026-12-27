import { parseArgs } from "node:util";
import { PipelineError } from "./db.ts";
import { runPipeline } from "./pipeline.ts";

const USAGE = "Usage: npm run pipeline -- --data <folder> --out <folder>";

try {
  const { values } = parseArgs({ options: { data: { type: "string" }, out: { type: "string" } } });
  if (!values.data || !values.out) throw new PipelineError(USAGE);
  const rows = await runPipeline({ dataDir: values.data, outDir: values.out });
  console.table(rows);
  console.log(`Wrote reject_log.csv and rules_report.md to ${values.out}`);
  console.log("Not implemented yet: privacy layer (clean.duckdb) and Query API.");
} catch (error) {
  // Other errors may quote data values, so only their type is printed.
  console.error(error instanceof PipelineError
    ? error.message
    : `Unexpected ${error instanceof Error ? error.constructor.name : "error"}. ${USAGE}`);
  process.exitCode = 1;
}
