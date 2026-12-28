import { existsSync } from "node:fs";
import { join } from "node:path";
import { FILES } from "./config.ts";
import { Db, PipelineError, lit } from "./db.ts";

export const PAGE_SIZE = 50;

export interface Entry {
  file: string; row_num: string; column_name: string | null; rule: string; action: string; scope: string;
}

export interface Filter { file: string; rule: string; show: string; page: number }

/**
 * One page of reject_log.csv for the local dashboard. The log holds record numbers and rules,
 * never data values. `show` is "discarded" (rejected or removed) or "all".
 */
export async function listRejects(outDir: string, { file, rule, show, page }: Filter) {
  const where = ["true"];
  if (file) {
    if (!(FILES as string[]).includes(file)) throw new PipelineError("Invalid file");
    where.push(`file = ${lit(file)}`);
  }
  if (rule) {
    if (!/^R[0-9]{2}$/.test(rule)) throw new PipelineError("Invalid rule");
    where.push(`rule = ${lit(rule)}`);
  }
  if (show !== "all") where.push("action IN ('rejected', 'removed')");
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) throw new PipelineError("Invalid page");

  const path = join(outDir, "reject_log.csv");
  if (!existsSync(path)) throw new PipelineError("reject_log.csv not found; run the pipeline first");
  const source = `read_csv(${lit(path)}, header = true, all_varchar = true) WHERE ${where.join(" AND ")}`;
  const db = await Db.open(":memory:");
  try {
    const total = await db.count(`SELECT count(*) AS n FROM ${source}`);
    const rows = await db.all<Entry>(`SELECT file, row_num, column_name, rule, action, scope FROM ${source}
      ORDER BY file, row_num::BIGINT, rule LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`);
    return { total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), rows };
  } finally {
    db.close();
  }
}
