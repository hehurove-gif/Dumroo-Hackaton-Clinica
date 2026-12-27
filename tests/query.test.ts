import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.ts";
import { runPipeline } from "../src/pipeline.ts";
import { runQuery, type Query } from "../src/query.ts";

// All data below is invented.
const patients = ["Id,BIRTHDATE,DEATHDATE,SSN,DRIVERS,PASSPORT,PREFIX,FIRST,LAST,SUFFIX,MAIDEN,BIRTHPLACE,ADDRESS,CITY,COUNTY,ZIP,LAT,LON"];
const conditions = ["START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION"];
const medications = ["START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION"];
const observations = ["DATE,PATIENT,ENCOUNTER,CODE,DESCRIPTION,VALUE,UNITS,TYPE"];

interface Case { birth?: string; diabetes?: boolean; labDate?: string; value?: string; twice?: boolean }
function add(id: string, c: Case = {}): void {
  const { birth = "1970-01-01", diabetes = true, labDate = "2020-03-11", value = "6.5" } = c;
  patients.push(`${id},${birth},,999-11-${id},,,,Qqfirst${id},Qqlast${id},,,,${id} Qqstreet,Qqcity,,,,`);
  if (diabetes) conditions.push(`2021-01-01,,${id},enc${id},44054006,x`);
  medications.push(`2020-03-10T12:00:00Z,,${id},enc${id},860975,x`);
  medications.push(`2021-03-10T12:00:00Z,,${id},enc${id},860975,x`);
  observations.push(`${labDate},${id},enc${id},4548-4,x,${value},%,numeric`);
  if (c.twice) observations.push(`2020-05-01,${id},enc${id},4548-4,x,7.5,%,numeric`);
}

// Ten patients that qualify; one has two high results and is counted once.
for (let i = 0; i < 9; i++) add(`ok${i}`);
add("exactly18", { birth: "2002-03-10", twice: true });
// None of these qualify.
add("sameday", { labDate: "2020-03-10" });
add("atlimit", { value: "5.7" });
add("child", { birth: "2002-03-11" });
add("nodiabetes", { diabetes: false });
observations.push("2020-04-01,ok0,encok0,1234-5,x,Qqlastok0 says no,,text");

const root = mkdtempSync(join(tmpdir(), "query-"));
const out = join(root, "out");
const database = join(out, "clean.duckdb");
const run = (outDir: string) =>
  runPipeline({ dataDir: root, outDir, vaultDir: join(root, "vault"), today: "2026-12-27" });
const cohort: Query = { type: "cohort", diagnosis: "44054006", drug: "metformin", minAge: 18,
  lab: "4548-4", operator: "gt", value: 5.7 };

const ids = async (path: string): Promise<string> => {
  const db = await Db.open(path, { access_mode: "READ_ONLY" });
  try {
    return JSON.stringify(await db.all("SELECT * FROM patients ORDER BY patient_id"));
  } finally {
    db.close();
  }
};

beforeAll(async () => {
  for (const [name, lines] of Object.entries({ patients, conditions, medications, observations })) {
    writeFileSync(join(root, `${name}.csv`), lines.join("\n") + "\n");
  }
  await run(out);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("query API", () => {
  it("applies same-day, threshold, age and diagnosis filters", async () => {
    expect(await runQuery(database, cohort)).toEqual({ status: "ok", count: 10 });
  });

  it("refuses 9 and answers 10", async () => {
    // Only nine of them have a result below 7 and no second one.
    expect(await runQuery(database, { type: "lab", code: "4548-4", operator: "gt", value: 7 }))
      .toEqual({ status: "refused", reason: "small_count" });
    expect((await runQuery(database, { type: "diagnosis", code: "44054006" })).status).toBe("ok");
  });

  it("T5: refuses a query that isolates one patient, and zero", async () => {
    for (const value of [7.4, 100]) {
      expect(await runQuery(database, { ...cohort, value } as Query))
        .toEqual({ status: "refused", reason: "small_count" });
    }
  });

  it("rejects free SQL in parameters", async () => {
    await expect(runQuery(database, { type: "drug", drug: "x' OR '1'='1" })).rejects.toThrow("Invalid ingredient");
    await expect(runQuery(database, { type: "diagnosis", code: "1 OR 1=1" })).rejects.toThrow("Invalid code");
  });
});

describe("privacy", () => {
  it("leaves no identity or original id anywhere in the outputs", () => {
    const all = ["clean.duckdb", "reject_log.csv", "rules_report.md"]
      .map((f) => readFileSync(join(out, f), "latin1")).join("");
    for (const secret of ["Qqfirst", "Qqlast", "Qqstreet", "Qqcity", "999-11-", "exactly18", "encok0", "2002-03-1"]) {
      expect(all).not.toContain(secret);
    }
  });

  it("gives the same pseudonyms on a second run", async () => {
    const second = join(root, "out2");
    await run(second);
    expect(await ids(join(second, "clean.duckdb"))).toBe(await ids(database));
  });

  it("refuses a vault inside the output folder", async () => {
    await expect(runPipeline({ dataDir: root, outDir: out, vaultDir: join(out, "vault") }))
      .rejects.toThrow("outside the output folder");
  });
});
