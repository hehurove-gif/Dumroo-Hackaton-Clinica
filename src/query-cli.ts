import { parseArgs } from "node:util";
import { PipelineError } from "./db.ts";
import { runQuery, type Operator, type Query } from "./query.ts";

const USAGE = `Usage: npm run query -- <query> --db <out>/clean.duckdb [options]
  diagnosis --code <SNOMED>
  lab       --code <LOINC> --op gt|gte|lt|lte --value <number>
  drug      --drug <ingredient>
  cohort    --diagnosis <SNOMED> --drug <ingredient> --min-age <n> --lab <LOINC> --op <op> --value <number>`;

try {
  const option = { type: "string" } as const;
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: { db: option, code: option, op: option, value: option, drug: option,
      diagnosis: option, "min-age": option, lab: option },
  });
  const need = (name: keyof typeof v): string => {
    const found = v[name];
    if (!found?.trim()) throw new PipelineError(USAGE);
    return found;
  };
  const type = positionals[0];
  let query: Query;
  if (type === "diagnosis") query = { type, code: need("code") };
  else if (type === "lab") query = { type, code: need("code"), operator: need("op") as Operator, value: Number(need("value")) };
  else if (type === "drug") query = { type, drug: need("drug") };
  else if (type === "cohort") {
    query = { type, diagnosis: need("diagnosis"), drug: need("drug"), minAge: Number(need("min-age")),
      lab: need("lab"), operator: need("op") as Operator, value: Number(need("value")) };
  } else throw new PipelineError(USAGE);

  console.log(JSON.stringify(await runQuery(need("db"), query)));
} catch (error) {
  console.error(error instanceof PipelineError ? error.message : USAGE);
  process.exitCode = 1;
}
