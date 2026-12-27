import { BRAND_ALIASES, DRUG_TABLE, SALT_WORDS } from "../config.ts";
import { type Db, lit } from "../db.ts";

const FORM = /\b(oral|tablet|capsule|solution|suspension|injection|injectable|inhaler|patch|cream|ointment|spray|system|pack|extended|delayed|release|chewable|metered|dose|prefilled|syringe|transdermal|topical|intrauterine|implant|vaginal|ring|gel|powder|drug)\b.*$/i;
/** Release and salt abbreviations that survive once the dose is gone: "Metformin ER 500mg". */
const ABBREVIATION = /\b(er|xr|xl|sr|dr|ir|hcl)\b/g;
const AMOUNT = /\s*\b\d+(\.\d+)?\s*(mg|mcg|ug|g|ml|unt|units?|meq|mmol|%|actuat|hr)?(\/\w+)?\b.*$/i;

/** Fallback for codes missing from the table: strip brand, dose and form from the description. */
export function ingredientsFromDescription(description: string): string[] {
  // Only after the first word, so "sodium chloride" or "calcium carbonate" stay whole.
  const salts = new RegExp(`(?<=\\w\\s+)(?<!^(sodium|potassium|calcium)\\s+)\\b(${SALT_WORDS.join("|")})\\b`, "g");
  const cleaned = description
    .replace(/\[[^\]]*\]/g, " ")              // brand in brackets
    .replace(/\bNDA\d+\b/gi, " ")             // NDA prefix
    .replace(/^\s*\d+(\.\d+)?\s*(hr|actuat|ml)\b/i, " "); // "24 HR", "200 ACTUAT"
  // Packs look like {21 (Drug A ...) / 7 (Drug B ...) } Pack
  const inPack = [...cleaned.matchAll(/\(([^()]*)\)/g)].map((m) => m[1]!);
  const parts = (cleaned.includes("{") && inPack.length ? inPack.join(" / ") : cleaned).split(/\d/.test(cleaned) ? " / " : "/");

  const names = parts.map((part) => part
    .replace(AMOUNT, "")
    .replace(FORM, "")
    .toLowerCase()
    .replace(salts, "")
    .replace(ABBREVIATION, "")
    .replace(/[{}(),]/g, " ")
    .replace(/\s+/g, " ")
    .trim());
  const generic = names.flatMap((n) => (Object.hasOwn(BRAND_ALIASES, n) ? BRAND_ALIASES[n]! : [n]));
  return [...new Set(generic.filter((n) => /[a-z]{3}/.test(n)))];
}

/** A description is free text, so a derived name is dropped if it contains any patient's identity. */
async function quotesAPatient(db: Db, names: string[]): Promise<boolean> {
  if (!names.length) return false;
  const found = await db.count(`SELECT count(*) AS n FROM clean_patients p,
    (VALUES ${names.map((n) => `(${lit(n)})`).join(", ")}) AS d(name)
    WHERE ${["first_value", "last_value"].map((c) =>
      `(length(p.${c}) >= 4 AND contains(d.name, lower(p.${c})))`).join(" OR ")}`);
  return found > 0;
}

/** Bridge table code -> ingredient, so combination drugs never duplicate a prescription. */
export async function mapDrugs(db: Db): Promise<void> {
  await db.run("CREATE TABLE drug_ingredients (code VARCHAR, ingredient VARCHAR, source VARCHAR)");
  const drugs = await db.all<{ code: string; description: string | null }>(
    "SELECT code, min(description) AS description FROM clean_medications GROUP BY code ORDER BY code");
  for (const { code, description } of drugs) {
    const known = DRUG_TABLE[code];
    let names = known ?? ingredientsFromDescription(description ?? "");
    if (!known && (await quotesAPatient(db, names))) names = [];
    const source = known ? "table" : names.length ? "fallback" : "unresolved";
    for (const name of names.length ? names : [null]) {
      await db.run(`INSERT INTO drug_ingredients VALUES
        (${lit(code)}, ${name === null ? "NULL" : lit(name)}, ${lit(source)})`);
    }
  }
}
