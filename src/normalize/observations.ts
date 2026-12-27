import { LABS, MAX_TEXT_VALUE_LENGTH, UNIT_ALIASES } from "../config.ts";
import { type Db, lit } from "../db.ts";
import { countRows, logRows } from "../log.ts";
import { calendarDate, hasTime, text, validCode } from "./common.ts";

const STG = "stg_observations";

export async function normalizeObservations(db: Db, today: string): Promise<void> {
  await stage(db, today);
  await applyUnitRules(db);
  await finish(db);
}

async function stage(db: Db, today: string): Promise<void> {
  const labCodes = Object.keys(LABS).map(lit).join(", ");
  await db.run(`CREATE TABLE ${STG} AS
    WITH o AS (
      SELECT *, ${text("PATIENT")} AS patient_id, ${text("CODE")} AS code_value,
        ${calendarDate("DATE")} AS obs_date, lower(${text("TYPE")}) AS value_type,
        ${text("VALUE")} AS raw_value, ${text("UNITS")} AS unit
      FROM raw_observations),
    n AS (
      SELECT *, (coalesce(value_type, '') = 'numeric' OR code_value IN (${labCodes})) AS is_numeric,
        CASE WHEN isfinite(try_cast(raw_value AS DOUBLE)) THEN try_cast(raw_value AS DOUBLE) END AS num
      FROM o)
    SELECT n.*, p.death_date, CASE
        WHEN n.copy_num > 1 THEN 'R09'
        WHEN n.patient_id IS NULL OR n.code_value IS NULL OR ${text('n."DATE"')} IS NULL THEN 'R07'
        WHEN NOT ${validCode("n.code_value")} THEN 'R27'
        WHEN n.obs_date IS NULL THEN 'R02'
        WHEN n.obs_date > DATE '${today}' THEN 'R03'
        WHEN p.patient_id IS NULL THEN 'R08'
        WHEN n.obs_date < p.birth_date THEN 'R03'
        WHEN n.is_numeric AND n.num IS NULL THEN 'R17'
      END AS drop_rule
    FROM n LEFT JOIN clean_patients p USING (patient_id)`);

  await logRows(db, "observations", STG, "drop_rule = 'R09'", "R09", "removed");
  for (const rule of ["R07", "R27", "R02", "R03", "R08", "R17"]) {
    await logRows(db, "observations", STG, `drop_rule = '${rule}'`, rule, "rejected");
  }
}

/** Unit and plausibility rules (R11-R16, R18, R19). One unit per lab afterwards. */
async function applyUnitRules(db: Db): Promise<void> {
  const kept = "drop_rule IS NULL AND is_numeric";
  const fix = async (where: string, set: string, rule: string, action: "fixed" | "flagged", column: string) => {
    await logRows(db, "observations", STG, where, rule, action, column, "value");
    if (set) await db.run(`UPDATE ${STG} SET ${set} WHERE ${where}`);
  };
  const reject = async (where: string, rule: string) => {
    await logRows(db, "observations", STG, where, rule, "rejected");
    await db.run(`UPDATE ${STG} SET drop_rule = ${lit(rule)} WHERE ${where}`);
  };

  for (const { from, to } of UNIT_ALIASES) {
    await fix(`${kept} AND unit = ${lit(from)}`, `unit = ${lit(to)}`, "R11", "fixed", "UNITS");
  }

  for (const [code, lab] of Object.entries(LABS)) {
    const here = `${kept} AND code_value = ${lit(code)}`;
    if (lab.mislabeled) {
      const { unit, scaleFrom, divideBy } = lab.mislabeled;
      const wrong = `${here} AND unit = ${lit(unit)}`;
      await fix(`${wrong} AND num >= ${scaleFrom}`,
        `num = num / ${divideBy}, unit = ${lit(lab.unit)}`, "R13", "fixed", "VALUE");
      await fix(`${wrong} AND num < ${scaleFrom}`, `unit = ${lit(lab.unit)}`, "R12", "flagged", "UNITS");
    }
    for (const other of lab.relabel ?? []) {
      await fix(`${here} AND unit = ${lit(other)}`, `unit = ${lit(lab.unit)}`, "R14", "flagged", "UNITS");
    }
    for (const [other, { factor, offset }] of Object.entries(lab.convert ?? {})) {
      await fix(`${here} AND unit = ${lit(other)}`,
        `num = ${factor} * num + ${offset}, unit = ${lit(lab.unit)}`, "R15", "fixed", "VALUE");
    }
    await reject(`${here} AND unit IS DISTINCT FROM ${lit(lab.unit)}`, "R16");
    if (lab.min !== undefined) await reject(`${here} AND num <= ${lab.min}`, "R18");
    if (lab.max !== undefined) await reject(`${here} AND num > ${lab.max}`, "R18");
    if (lab.flagBelow !== undefined) {
      await fix(`${here} AND num < ${lab.flagBelow}`, "", "R19", "flagged", "VALUE");
    }
  }

  // Labs without a configured rule: if units are mixed, keep the most frequent one and reject the rest.
  await db.run(`CREATE TABLE main_unit AS
    SELECT code_value, unit FROM ${STG} WHERE ${kept} AND unit IS NOT NULL
    GROUP BY code_value, unit
    QUALIFY row_number() OVER (PARTITION BY code_value ORDER BY count(*) DESC, unit) = 1`);
  await reject(`${kept} AND EXISTS (SELECT 1 FROM main_unit m
    WHERE m.code_value = ${STG}.code_value AND m.unit IS DISTINCT FROM ${STG}.unit)`, "R16");
}

async function finish(db: Db): Promise<void> {
  const kept = "drop_rule IS NULL";
  const longText = `${kept} AND NOT is_numeric AND length(raw_value) > ${MAX_TEXT_VALUE_LENGTH}`;
  await logRows(db, "observations", STG, `${kept} AND obs_date > death_date`, "R04", "flagged");
  await logRows(db, "observations", STG, longText, "R25", "removed", "VALUE", "value");

  await db.run(`CREATE TABLE r10_observations AS SELECT row_num FROM ${STG} WHERE ${kept}
    QUALIFY count(*) OVER (PARTITION BY patient_id, code_value, "DATE") > 1`);
  await logRows(db, "observations", "r10_observations", "true", "R10", "flagged");

  await countRows(db, "observations", STG, `${kept} AND ${hasTime('"DATE"')}`, "R01");
  await countRows(db, "observations", STG, `${kept} AND NOT is_numeric AND unit IS NULL`, "R20");
  await countRows(db, "observations", STG, `${kept} AND ${text("ENCOUNTER")} IS NULL`, "R21");

  await db.run(`CREATE TABLE clean_observations AS
    SELECT row_num, patient_id, ${text("ENCOUNTER")} AS encounter_id, code_value AS code,
      ${text("DESCRIPTION")} AS description, obs_date,
      CASE WHEN is_numeric THEN num END AS value_num,
      CASE WHEN NOT is_numeric AND length(raw_value) <= ${MAX_TEXT_VALUE_LENGTH} THEN raw_value END AS value_text,
      unit, value_type
    FROM ${STG} WHERE ${kept}`);
}
