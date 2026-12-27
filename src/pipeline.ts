import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Db, lit } from "./db.ts";
import { createLogTables } from "./log.ts";
import { ingest } from "./ingest.ts";
import { normalizePatients } from "./normalize/patients.ts";
import { normalizeEvents } from "./normalize/events.ts";
import { normalizeObservations } from "./normalize/observations.ts";
import { mapDrugs } from "./normalize/drugs.ts";
import { reconcile, writeOutputs, type Reconciliation } from "./report.ts";

export interface Options {
  dataDir: string;
  outDir: string;
  /** Dates after this one are rejected (YYYY-MM-DD). Defaults to today. */
  today?: string;
}

/**
 * raw and staging data contain identities, so they live in a temporary database
 * that is deleted when the run ends, also when it fails.
 */
export async function runPipeline({ dataDir, outDir, today }: Options): Promise<Reconciliation[]> {
  const asOf = today ?? new Date().toISOString().slice(0, 10);
  const workDir = mkdtempSync(join(tmpdir(), "clinical-"));
  let db: Db | undefined;
  try {
    db = await Db.open(join(workDir, "work.duckdb"));
    await db.run(`SET temp_directory = ${lit(join(workDir, "spill"))}`);
    await createLogTables(db);
    const totals = await ingest(db, dataDir);
    await normalizePatients(db, asOf);
    await normalizeEvents(db, "conditions", asOf);
    await normalizeEvents(db, "medications", asOf);
    await normalizeObservations(db, asOf);
    await mapDrugs(db);
    const rows = await reconcile(db, totals);
    mkdirSync(outDir, { recursive: true });
    await writeOutputs(db, outDir, rows);
    return rows;
  } finally {
    db?.close();
    rmSync(workDir, { recursive: true, force: true });
  }
}
