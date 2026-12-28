import { readFileSync } from "node:fs";
import { join } from "node:path";
import research from "../config/research.json" with { type: "json" };
import { PipelineError } from "./db.ts";
import { runQuery, topGroups, type Operator } from "./query.ts";

/** Everything the dashboard shows. The same object is served live and published. */
export async function dashboardData(outDir: string, live: boolean) {
  let summary: { reconciliation: unknown[]; rules: unknown[]; log?: unknown[] };
  try {
    summary = JSON.parse(readFileSync(join(outDir, "summary.json"), "utf8"));
  } catch {
    throw new PipelineError("summary.json not found; run the pipeline first");
  }
  if (!summary.log) throw new PipelineError("summary.json is from an older version; run the pipeline again");
  const database = join(outDir, "clean.duckdb");
  return {
    live,
    research: {
      ...research,
      answer: await runQuery(database, { type: "cohort", ...research, operator: research.operator as Operator }),
    },
    diagnoses: await topGroups(database, "diagnosis"),
    drugs: await topGroups(database, "drug"),
    ...summary,
  };
}
