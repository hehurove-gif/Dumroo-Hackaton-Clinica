import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Db } from "../src/db.ts";
import { runPipeline } from "../src/pipeline.ts";

// All data built here is invented.
export const HEADERS = {
  patients: "Id,BIRTHDATE,DEATHDATE,SSN,DRIVERS,PASSPORT,PREFIX,FIRST,LAST,SUFFIX,MAIDEN,BIRTHPLACE,ADDRESS,CITY,COUNTY,ZIP,LAT,LON",
  conditions: "START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION",
  medications: "START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION",
  observations: "DATE,PATIENT,ENCOUNTER,CODE,DESCRIPTION,VALUE,UNITS,TYPE",
};
export type Name = keyof typeof HEADERS;
export type Rows = Partial<Record<Name, string[]>>;

export const person = (id: string, birth = "1970-01-01") => `${id},${birth},,,,,,,,,,,,,,,,`;

export function folder(rows: Rows = {}, prefix = "case-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  for (const name of Object.keys(HEADERS) as Name[]) {
    writeFileSync(join(dir, `${name}.csv`), [HEADERS[name], ...(rows[name] ?? [])].join("\n") + "\n");
  }
  return dir;
}

export async function run(dir: string) {
  const outDir = join(dir, "out");
  const rows = await runPipeline({ dataDir: dir, outDir, vaultDir: join(dir, "vault"), today: "2026-12-27" });
  return { outDir, rows, database: join(outDir, "clean.duckdb") };
}

export async function select<T = Record<string, unknown>>(database: string, sql: string): Promise<T[]> {
  const db = await Db.open(database, { access_mode: "READ_ONLY" });
  try {
    return await db.all<T>(sql);
  } finally {
    db.close();
  }
}
