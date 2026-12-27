import type { Db } from "../db.ts";
import { countRows, logRows } from "../log.ts";
import { calendarDate, hasTime, text } from "./common.ts";

const OPTIONAL = ["SSN", "DRIVERS", "PASSPORT", "PREFIX", "FIRST", "LAST", "SUFFIX", "MAIDEN",
  "BIRTHPLACE", "ADDRESS", "CITY", "COUNTY", "ZIP", "LAT", "LON"];

export async function normalizePatients(db: Db, today: string): Promise<void> {
  await db.run(`CREATE TABLE stg_patients AS
    WITH p AS (
      SELECT *, ${text("Id")} AS patient_id,
        ${calendarDate("BIRTHDATE")} AS birth_date,
        ${calendarDate("DEATHDATE")} AS death_raw
      FROM raw_patients),
    ids AS (
      SELECT patient_id, count(DISTINCT row_hash) AS versions FROM p GROUP BY patient_id)
    SELECT p.*, CASE
        WHEN p.copy_num > 1 THEN 'R09'
        WHEN p.patient_id IS NULL OR ${text("p.BIRTHDATE")} IS NULL THEN 'R07'
        WHEN ids.versions > 1 THEN 'R23'
        WHEN p.birth_date IS NULL THEN 'R02'
        WHEN p.birth_date > DATE '${today}' THEN 'R03'
      END AS drop_rule
    FROM p LEFT JOIN ids USING (patient_id)`);

  await logRows(db, "patients", "stg_patients", "drop_rule = 'R09'", "R09", "removed");
  for (const rule of ["R07", "R23", "R02", "R03"]) {
    await logRows(db, "patients", "stg_patients", `drop_rule = '${rule}'`, rule, "rejected");
  }

  const kept = "drop_rule IS NULL";
  const deathUnreadable = `${kept} AND ${text("DEATHDATE")} IS NOT NULL AND death_raw IS NULL`;
  const deathBeforeBirth = `${kept} AND death_raw < birth_date`;
  await logRows(db, "patients", "stg_patients", deathUnreadable, "R24", "flagged", "DEATHDATE", "value");
  await logRows(db, "patients", "stg_patients", deathBeforeBirth, "R05", "flagged", "DEATHDATE", "value");
  await countRows(db, "patients", "stg_patients",
    `${kept} AND (${hasTime("BIRTHDATE")} OR ${hasTime("DEATHDATE")})`, "R01");
  await countRows(db, "patients", "stg_patients", `${kept} AND ${text("DEATHDATE")} IS NULL`, "R06");
  await countRows(db, "patients", "stg_patients",
    `${kept} AND (${OPTIONAL.map((c) => `${text(c)} IS NULL`).join(" OR ")})`, "R22");

  // Still identifiable: lives only in the temporary database.
  await db.run(`CREATE TABLE clean_patients AS
    SELECT row_num, patient_id, birth_date,
      CASE WHEN death_raw >= birth_date THEN death_raw END AS death_date,
      ${OPTIONAL.map((c) => `${text(c)} AS ${c.toLowerCase()}_value`).join(", ")}
    FROM stg_patients WHERE ${kept}`);
}
