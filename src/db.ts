import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";

/** Errors whose message is safe to show: they never contain data values. */
export class PipelineError extends Error {}

export const lit = (s: string): string => `'${s.replaceAll("'", "''")}'`;
export const ident = (s: string): string => `"${s.replaceAll('"', '""')}"`;

export class Db {
  private constructor(
    private readonly instance: DuckDBInstance,
    private readonly conn: DuckDBConnection,
  ) {}

  static async open(path: string, options?: Record<string, string>): Promise<Db> {
    const instance = await DuckDBInstance.create(path, options);
    return new Db(instance, await instance.connect());
  }

  async run(sql: string): Promise<void> {
    await this.conn.run(sql);
  }

  async all<T = Record<string, unknown>>(sql: string): Promise<T[]> {
    const reader = await this.conn.runAndReadAll(sql);
    return reader.getRowObjectsJson() as T[];
  }

  async count(sql: string): Promise<number> {
    const [row] = await this.all<{ n: string | number }>(sql);
    return Number(row?.n ?? 0);
  }

  close(): void {
    this.conn.closeSync();
    this.instance.closeSync();
  }
}
