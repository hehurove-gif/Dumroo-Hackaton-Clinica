import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { dashboardData } from "./dashboard-data.ts";
import { PipelineError } from "./db.ts";

// Writes the precomputed counts that the published dashboard reads. No rows, no identifiers.
try {
  const { values } = parseArgs({ options: { out: { type: "string", default: "out" } } });
  writeFileSync("web/public/snapshot.json", JSON.stringify(await dashboardData(values.out, false)));
  console.log("Wrote web/public/snapshot.json");
} catch (error) {
  console.error(error instanceof PipelineError ? error.message : "Could not build the snapshot");
  process.exitCode = 1;
}
