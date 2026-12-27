import { type Db, lit } from "./db.ts";
import type { FileName } from "./config.ts";

export type Action = "rejected" | "removed" | "flagged" | "fixed";
export type Scope = "row" | "value";

export async function createLogTables(db: Db): Promise<void> {
  await db.run(`CREATE TABLE reject_log (file VARCHAR, row_num BIGINT, column_name VARCHAR,
    rule VARCHAR, action VARCHAR, scope VARCHAR)`);
  await db.run(`CREATE TABLE rule_counts (file VARCHAR, rule VARCHAR, n BIGINT)`);
}

/** Logs one entry for every row of `table` that matches `where`. Values are never stored. */
export async function logRows(
  db: Db, file: FileName, table: string, where: string,
  rule: string, action: Action, column = "", scope: Scope = "row",
): Promise<void> {
  await db.run(`INSERT INTO reject_log
    SELECT ${lit(file)}, row_num, ${lit(column)}, ${lit(rule)}, ${lit(action)}, ${lit(scope)}
    FROM ${table} WHERE ${where}`);
}

/** For rules that are expected behavior (empty STOP, etc.): counted, not logged row by row. */
export async function countRows(
  db: Db, file: FileName, table: string, where: string, rule: string,
): Promise<void> {
  await db.run(`INSERT INTO rule_counts SELECT ${lit(file)}, ${lit(rule)}, count(*) FROM ${table} WHERE ${where}`);
}
