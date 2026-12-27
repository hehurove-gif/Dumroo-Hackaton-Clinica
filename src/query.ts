import { existsSync } from "node:fs";
import { Db, PipelineError, lit } from "./db.ts";

export const MIN_COUNT = 10;
export const OPERATORS = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
export type Operator = keyof typeof OPERATORS;

export type Query =
  | { type: "diagnosis"; code: string }
  | { type: "lab"; code: string; operator: Operator; value: number }
  | { type: "drug"; drug: string }
  | { type: "cohort"; diagnosis: string; drug: string; minAge: number; lab: string; operator: Operator; value: number };

export type Answer = { status: "ok"; count: number } | { status: "refused"; reason: "small_count" };

// Parameters are validated against closed formats, so no free SQL can get in.
const code = (v: string): string => {
  if (!/^[0-9]{1,18}(-[0-9])?$/.test(v)) throw new PipelineError("Invalid code");
  return lit(v);
};
const ingredient = (v: string): string => {
  const name = v.trim().toLowerCase();
  if (!/^[a-z][a-z0-9 -]{1,60}$/.test(name)) throw new PipelineError("Invalid ingredient");
  return lit(name);
};
const operator = (v: string): string => {
  if (!Object.hasOwn(OPERATORS, v)) throw new PipelineError("Invalid operator (use gt, gte, lt or lte)");
  return OPERATORS[v as Operator];
};
const number = (v: number): number => {
  if (!Number.isFinite(v)) throw new PipelineError("Invalid number");
  return v;
};

const drugCodes = (name: string) => `SELECT code FROM drug_ingredients WHERE ingredient = ${ingredient(name)}`;

/** SQL that returns the set of matching patients. */
function patients(q: Query): string {
  switch (q.type) {
    case "diagnosis":
      return `SELECT patient_id FROM conditions WHERE code = ${code(q.code)}`;
    case "lab":
      return `SELECT patient_id FROM observations
        WHERE code = ${code(q.code)} AND value_num ${operator(q.operator)} ${number(q.value)}`;
    case "drug":
      return `SELECT patient_id FROM medications WHERE code IN (${drugCodes(q.drug)})`;
    case "cohort":
      // First exposure per patient; the lab must be on a strictly later day.
      return `WITH first_use AS (
          SELECT patient_id, min(start_date) AS first_date, arg_min(age_at_event, start_date) AS age
          FROM medications WHERE code IN (${drugCodes(q.drug)}) GROUP BY patient_id)
        SELECT f.patient_id FROM first_use f
        WHERE f.age >= ${number(q.minAge)}
          AND f.patient_id IN (SELECT patient_id FROM conditions WHERE code = ${code(q.diagnosis)})
          AND EXISTS (SELECT 1 FROM observations o
            WHERE o.patient_id = f.patient_id AND o.code = ${code(q.lab)} AND o.obs_date > f.first_date
              AND o.value_num ${operator(q.operator)} ${number(q.value)})`;
    default:
      throw new PipelineError("Unknown query");
  }
}

export interface Group { label: string; count: number }

/** Largest groups by distinct patients. Groups below the minimum are never selected. */
export async function topGroups(databasePath: string, by: "diagnosis" | "drug", limit = 10): Promise<Group[]> {
  const source = by === "diagnosis"
    ? "SELECT l.label, c.patient_id FROM conditions c JOIN diagnosis_labels l USING (code)"
    : "SELECT d.ingredient AS label, m.patient_id FROM medications m JOIN drug_ingredients d USING (code)";
  const db = await Db.open(databasePath, { access_mode: "READ_ONLY" });
  try {
    const found = await db.all<{ label: string; n: string }>(`SELECT label, count(DISTINCT patient_id) AS n
      FROM (${source}) WHERE label IS NOT NULL GROUP BY label
      HAVING count(DISTINCT patient_id) >= ${MIN_COUNT} ORDER BY n DESC, label LIMIT ${limit}`);
    return found.map((g) => ({ label: g.label, count: Number(g.n) }));
  } finally {
    db.close();
  }
}

/** Read-only. Returns a count of distinct patients, never rows; counts below 10 are refused. */
export async function runQuery(databasePath: string, query: Query): Promise<Answer> {
  const sql = `SELECT count(DISTINCT patient_id) AS n FROM (${patients(query)})`;
  if (!existsSync(databasePath)) throw new PipelineError("Database not found; run the pipeline first");
  const db = await Db.open(databasePath, { access_mode: "READ_ONLY" });
  try {
    const count = await db.count(sql);
    return count < MIN_COUNT ? { status: "refused", reason: "small_count" } : { status: "ok", count };
  } finally {
    db.close();
  }
}
