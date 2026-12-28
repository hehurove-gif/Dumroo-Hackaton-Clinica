import { join } from "node:path";
import { parseArgs } from "node:util";
import research from "../config/research.json" with { type: "json" };
import { families, findLeaks } from "./attack.ts";
import { PipelineError } from "./db.ts";
import type { Operator, Query } from "./query.ts";

const SYMBOL = { gt: ">", gte: ">=", lt: "<", lte: "<=" };

function describe(q: Query): string {
  if (q.type === "lab") return `lab ${q.code} ${SYMBOL[q.operator]} ${q.value}`;
  if (q.type === "cohort") return `cohort, age ${q.minAge}+, ${q.lab} ${SYMBOL[q.operator]} ${q.value}`;
  return q.type;
}

// An internal check for whoever holds the data: it is not part of the API or the dashboard,
// and it never reads or prints who the patients are.
try {
  const { values } = parseArgs({ options: { out: { type: "string", default: "out" } } });
  const { answered, leaks } = await findLeaks(join(values.out, "clean.duckdb"),
    families({ type: "cohort", ...research, operator: research.operator as Operator }));
  console.log(`${answered} queries were answered. ${leaks.length} pairs of them isolate fewer than 10 patients.`);
  console.table(leaks.slice(0, 8).map((l) => ({
    "query A": describe(l.wide), A: l.wideCount, "query B": describe(l.narrow), B: l.narrowCount, "A - B": l.isolated,
  })));
} catch (error) {
  console.error(error instanceof PipelineError ? error.message : "Could not run the attack demo");
  process.exitCode = 1;
}
