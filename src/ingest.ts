import { existsSync } from "node:fs";
import { join } from "node:path";
import { FILES, REQUIRED_COLUMNS, type FileName } from "./config.ts";
import { type Db, PipelineError, ident, lit } from "./db.ts";

const CSV_OPTIONS = `header = true, all_varchar = true, delim = ',', quote = '"', escape = '"'`;

/**
 * Loads each CSV as text into raw_<file> with its source record number (1 = first data row).
 * Malformed records are logged as R00 and counted, so nothing disappears silently.
 */
export async function ingest(db: Db, dataDir: string): Promise<Record<FileName, number>> {
  const missing = FILES.filter((f) => !existsSync(join(dataDir, `${f}.csv`)));
  if (missing.length) {
    throw new PipelineError(`Missing input file(s): ${missing.map((f) => `${f}.csv`).join(", ")}`);
  }

  const totals = {} as Record<FileName, number>;
  for (const file of FILES) totals[file] = await loadFile(db, file, join(dataDir, `${file}.csv`));
  return totals;
}

async function loadFile(db: Db, file: FileName, path: string): Promise<number> {
  await db.run("DROP TABLE IF EXISTS reject_errors");
  await db.run("DROP TABLE IF EXISTS reject_scans");
  try {
    await db.run(`CREATE TABLE load_${file} AS
      SELECT * FROM read_csv(${lit(path)}, ${CSV_OPTIONS}, store_rejects = true)`);
  } catch {
    // The original message can quote a raw line, so it is not forwarded.
    throw new PipelineError(`${file}.csv could not be read as CSV`);
  }

  const header = (await db.all<{ column_name: string }>(`DESCRIBE load_${file}`)).map((r) => r.column_name);
  const byLower = new Map(header.map((h) => [h.toLowerCase(), h]));
  const absent = REQUIRED_COLUMNS[file].filter((c) => !byLower.has(c.toLowerCase()));
  if (absent.length) throw new PipelineError(`${file}.csv is missing column(s): ${absent.join(", ")}`);

  // line 1 is the header, so record number = line - 1
  await db.run(`CREATE OR REPLACE TABLE bad AS
    SELECT b, row_number() OVER (ORDER BY b) AS i
    FROM (SELECT DISTINCT line - 1 AS b FROM reject_errors)`);
  const malformed = await db.count("SELECT count(*) AS n FROM bad");

  // Extra columns are kept only to decide whether two rows are exact duplicates.
  const required = REQUIRED_COLUMNS[file].map((c) => `${ident(byLower.get(c.toLowerCase())!)} AS ${ident(c)}`);
  const columns = header.map(ident).join(", ");
  const shift = malformed ? "+ (SELECT count(*) FROM bad WHERE bad.b - bad.i < s.k)" : "";
  await db.run(`CREATE TABLE raw_${file} AS
    WITH s AS (SELECT row_number() OVER () AS k, hash(${columns}) AS row_hash, * FROM load_${file})
    SELECT s.k ${shift} AS row_num, s.row_hash,
      row_number() OVER (PARTITION BY ${header.map((h) => `s.${ident(h)}`).join(", ")} ORDER BY s.k) AS copy_num,
      ${required.join(", ")}
    FROM s`);
  await db.run(`DROP TABLE load_${file}`);

  await db.run(`INSERT INTO reject_log SELECT ${lit(file)}, b, '', 'R00', 'rejected', 'row' FROM bad`);
  return (await db.count(`SELECT count(*) AS n FROM raw_${file}`)) + malformed;
}
