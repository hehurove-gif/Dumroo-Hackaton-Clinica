import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type Db, PipelineError, lit } from "./db.ts";
import { logRows } from "./log.ts";

/** Reuses the key in the vault, or creates one. The same key gives the same pseudonyms. */
export function loadKey(vaultDir: string, outDir: string): string {
  const inside = relative(resolve(outDir), resolve(vaultDir));
  if (!inside.startsWith("..") && !isAbsolute(inside)) {
    throw new PipelineError("The vault must be outside the output folder");
  }
  const path = join(vaultDir, "key.hex");
  if (!existsSync(path)) {
    mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
    writeFileSync(path, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  }
  const key = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(key)) throw new PipelineError("The vault key is damaged");
  return key;
}

/** Keyed hash (HMAC-like, nested SHA-256). NULL stays NULL. */
function pseudonym(key: string, prefix: string, expression: string): string {
  const inner = lit(`${key.slice(0, 32)}|${prefix}|`);
  const outer = lit(`${key.slice(32)}|`);
  return `CASE WHEN ${expression} IS NOT NULL THEN
    ${lit(`${prefix}_`)} || substr(sha256(${outer} || sha256(${inner} || ${expression})), 1, 16) END`;
}

/**
 * One offset per patient, -365..-1 or 1..365 days, derived from the secret key. The same offset moves
 * every date of that patient, so order and intervals survive. Without it, exact dates plus the age
 * at each event would give away the birth date.
 */
async function buildDateShifts(db: Db, key: string): Promise<void> {
  const hash = `sha256(${lit(`${key.slice(32)}|`)} || sha256(${lit(`${key.slice(0, 32)}|shift|`)} || patient_id))`;
  await db.run(`CREATE TABLE date_shift AS
    SELECT patient_id, (CASE WHEN n >= 365 THEN n - 364 ELSE n - 365 END)::INTEGER AS days
    FROM (SELECT patient_id, ('0x' || substr(${hash}, 1, 8))::BIGINT % 730 AS n FROM clean_patients)`);
}

/** Completed years on the event date; 90 and above are grouped. */
const AGE = "least(date_sub('year', p.birth_date, EVENT), 90)";

/**
 * Builds the private tables. Only these are exported: no birth or death dates,
 * no descriptions, no demographics.
 */
export async function buildPrivate(db: Db, key: string): Promise<void> {
  const id = (prefix: string, expression: string) => pseudonym(key, prefix, expression);
  const joined = (...columns: string[]) => `nullif(concat_ws('|', ${columns.join(", ")}), '')`;

  await removeIdentifyingText(db);

  await buildDateShifts(db, key);
  await db.run("CREATE SCHEMA private");
  await db.run(`CREATE TABLE private.patients AS SELECT
      ${id("P", "patient_id")} AS patient_id,
      ${id("S", "ssn_value")} AS ssn_id,
      ${id("D", "drivers_value")} AS drivers_id,
      ${id("X", "passport_value")} AS passport_id,
      ${id("N", joined("prefix_value", "first_value", "last_value", "suffix_value", "maiden_value"))} AS person_id,
      ${id("A", joined("address_value", "city_value", "county_value", "zip_value", "lat_value", "lon_value", "birthplace_value"))} AS address_id
    FROM clean_patients ORDER BY 1`);

  const event = (table: string, date: string, columns: string) => db.run(`CREATE TABLE private.${table} AS SELECT
      ${id("P", "e.patient_id")} AS patient_id,
      ${id("E", "e.encounter_id")} AS encounter_id,
      e.code, ${columns},
      ${AGE.replace("EVENT", `e.${date}`)} AS age_at_event
    FROM clean_${table} e JOIN clean_patients p USING (patient_id)
    JOIN date_shift s USING (patient_id)`);

  const period = "e.start_date + s.days AS start_date, e.stop_date + s.days AS stop_date";
  await event("conditions", "start_date", period);
  await event("medications", "start_date", period);
  await event("observations", "obs_date", "e.obs_date + s.days AS obs_date, e.value_num, e.value_text, e.unit");
  await db.run("CREATE TABLE private.drug_ingredients AS SELECT * FROM drug_ingredients");
  // Terminology names for the dashboard, only for codes shared by at least 10 patients.
  await db.run(`CREATE TABLE private.diagnosis_labels AS
    SELECT code, description AS label FROM clean_conditions WHERE description IS NOT NULL
    GROUP BY code, description HAVING count(DISTINCT patient_id) >= 10
    QUALIFY row_number() OVER (PARTITION BY code ORDER BY count(DISTINCT patient_id) DESC, description) = 1`);
}

/** R26: a short text answer that contains the patient's own identity is not copied. */
async function removeIdentifyingText(db: Db): Promise<void> {
  const has = (column: string, minLength: number) =>
    `(length(p.${column}) >= ${minLength} AND contains(lower(o.value_text), lower(p.${column})))`;
  await db.run(`CREATE TABLE r26 AS SELECT o.row_num FROM clean_observations o
    JOIN clean_patients p USING (patient_id)
    WHERE o.value_text IS NOT NULL AND (${has("first_value", 4)} OR ${has("last_value", 4)}
      OR ${has("patient_id", 6)} OR ${has("ssn_value", 6)} OR ${has("address_value", 8)})`);
  await logRows(db, "observations", "r26", "true", "R26", "removed", "VALUE", "value");
  await db.run("UPDATE clean_observations SET value_text = NULL WHERE row_num IN (SELECT row_num FROM r26)");
}

export async function exportPrivate(db: Db, outDir: string): Promise<void> {
  const path = join(outDir, "clean.duckdb");
  try {
    await db.run(`ATTACH ${lit(path)} AS published`);
    for (const table of ["patients", "conditions", "medications", "observations", "drug_ingredients", "diagnosis_labels"]) {
      await db.run(`CREATE TABLE published.${table} AS SELECT * FROM private.${table}`);
    }
    await db.run("DETACH published");
  } catch {
    removeDatabase(outDir);
    throw new PipelineError("Could not write clean.duckdb");
  }
}

export function removeDatabase(outDir: string): void {
  try {
    for (const name of ["clean.duckdb", "clean.duckdb.wal"]) rmSync(join(outDir, name), { force: true });
  } catch {
    throw new PipelineError("Cannot replace clean.duckdb. Close the dashboard or any program using it.");
  }
}
