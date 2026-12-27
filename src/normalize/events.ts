import type { Db } from "../db.ts";
import { countRows, logRows } from "../log.ts";
import { calendarDate, hasTime, text, validCode } from "./common.ts";

/** conditions and medications share the same shape: START, STOP, PATIENT, ENCOUNTER, CODE. */
export async function normalizeEvents(db: Db, file: "conditions" | "medications", today: string): Promise<void> {
  const stg = `stg_${file}`;
  await db.run(`CREATE TABLE ${stg} AS
    WITH e AS (
      SELECT *, ${text("PATIENT")} AS patient_id, ${text("CODE")} AS code_value,
        ${calendarDate("START")} AS start_date, ${calendarDate("STOP")} AS stop_raw
      FROM raw_${file})
    SELECT e.*, p.death_date, CASE
        WHEN e.copy_num > 1 THEN 'R09'
        WHEN e.patient_id IS NULL OR e.code_value IS NULL OR ${text("e.START")} IS NULL THEN 'R07'
        WHEN NOT ${validCode("e.code_value")} THEN 'R27'
        WHEN e.start_date IS NULL THEN 'R02'
        WHEN e.start_date > DATE '${today}' THEN 'R03'
        WHEN p.patient_id IS NULL THEN 'R08'
        WHEN e.start_date < p.birth_date THEN 'R03'
      END AS drop_rule
    FROM e LEFT JOIN clean_patients p USING (patient_id)`);

  await logRows(db, file, stg, "drop_rule = 'R09'", "R09", "removed");
  for (const rule of ["R07", "R27", "R02", "R03", "R08"]) {
    await logRows(db, file, stg, `drop_rule = '${rule}'`, rule, "rejected");
  }

  const kept = "drop_rule IS NULL";
  await logRows(db, file, stg, `${kept} AND start_date > death_date`, "R04", "flagged");
  await logRows(db, file, stg, `${kept} AND stop_raw < start_date`, "R05", "flagged", "STOP", "value");
  await logRows(db, file, stg, `${kept} AND ${text("STOP")} IS NOT NULL AND stop_raw IS NULL`,
    "R24", "flagged", "STOP", "value");

  // R10: same key, different content. Kept, because nothing proves it is an error.
  await db.run(`CREATE TABLE r10_${file} AS SELECT row_num FROM ${stg} WHERE ${kept}
    QUALIFY count(*) OVER (PARTITION BY patient_id, code_value, START) > 1`);
  await logRows(db, file, `r10_${file}`, "true", "R10", "flagged");

  await countRows(db, file, stg, `${kept} AND (${hasTime("START")} OR ${hasTime("STOP")})`, "R01");
  await countRows(db, file, stg, `${kept} AND ${text("STOP")} IS NULL`, "R06");
  await countRows(db, file, stg, `${kept} AND ${text("ENCOUNTER")} IS NULL`, "R21");

  await db.run(`CREATE TABLE clean_${file} AS
    SELECT row_num, patient_id, ${text("ENCOUNTER")} AS encounter_id, code_value AS code,
      ${text("DESCRIPTION")} AS description, start_date,
      CASE WHEN stop_raw >= start_date THEN stop_raw END AS stop_date
    FROM ${stg} WHERE ${kept}`);
}
