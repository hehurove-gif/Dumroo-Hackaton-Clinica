import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runPipeline } from "../src/pipeline.ts";
import { ingredientsFromDescription } from "../src/normalize/drugs.ts";
import type { Reconciliation } from "../src/report.ts";

// All data below is invented.
const PATIENT_HEADER = "Id,BIRTHDATE,DEATHDATE,SSN,DRIVERS,PASSPORT,PREFIX,FIRST,LAST,SUFFIX,MAIDEN,BIRTHPLACE,ADDRESS,CITY,COUNTY,ZIP,LAT,LON";
const patient = (id: string, birth = "1970-05-01", last = "Zzlastname") =>
  `${id},${birth},,999-00-0000,,,,Zzfirst,${last},,,,1 Zzstreet,Zzcity,,,,`;
const obs = (patientId: string, date: string, value: string, unit = "%", code = "4548-4", type = "numeric") =>
  `${date},${patientId},,${code},x,${value},${unit},${type}`;

const CSV = {
  patients: [PATIENT_HEADER, patient("p1"), patient("p2"), patient("p3"), patient("p3", "1971-01-01")],
  conditions: ["START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION",
    "2020-01-01,,p1,e1,44054006,Diabetes",
    "2020-01-01,,p1,e1,44054006,Diabetes",  // exact duplicate
    "2021-02-30,,p1,e1,1,bad date",          // T3
    "2020-01-01,,ghost,e1,1,unknown",        // T4
    "2020-01-01,,p3,e1,1,rejected patient",
    "broken,row",
    "2020-03-01,,p2,e1,1,after broken row"],
  medications: ["START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION",
    "2020-05-02T23:30:00Z,2020-05-01T00:00:00Z,p1,e1,860975,Metformin"], // T6
  observations: ["DATE,PATIENT,ENCOUNTER,CODE,DESCRIPTION,VALUE,UNITS,TYPE",
    obs("p1", "2020-06-01", "53", "mmol/mol"),  // T1
    obs("p1", "2020-06-02", "100", "mg/dL"),    // T2
    obs("p1", "2020-06-03", "abc"),
    obs("p1", "2020-06-04", "25"),
    obs("p1", "2020-06-05", "3.0", "g/L", "10834-0"),
    obs("p1", "2020-06-06", "31", "g/L", "10834-0"),
    obs("p1", "2020-06-07", "z".repeat(101), "", "29303009", "text")],
};

const root = mkdtempSync(join(tmpdir(), "test-"));
const out = join(root, "out");
let rows: Reconciliation[];
let log: string[];

const writeData = (dir: string, files: Partial<typeof CSV>) => {
  for (const [name, lines] of Object.entries(files)) writeFileSync(join(dir, `${name}.csv`), lines.join("\n") + "\n");
};

beforeAll(async () => {
  writeData(root, CSV);
  rows = await runPipeline({ dataDir: root, outDir: out, vaultDir: join(root, "vault"), today: "2026-12-27" });
  log = readFileSync(join(out, "reject_log.csv"), "utf8").trim().split("\n");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("pipeline", () => {
  it("reconciles every file", () => {
    for (const r of rows) expect(r.clean + r.rejected + r.removed).toBe(r.read);
    expect(rows.map((r) => [r.file, r.read, r.clean])).toEqual([
      ["patients", 4, 2], ["conditions", 7, 2], ["medications", 1, 1], ["observations", 7, 4]]);
  });

  it.each([
    ["rejected patient id", "patients,3,,R23,rejected,row"],
    ["exact duplicate", "conditions,2,,R09,removed,row"],
    ["T3 impossible date", "conditions,3,,R02,rejected,row"],
    ["T4 unknown patient", "conditions,4,,R08,rejected,row"],
    ["records of a rejected patient", "conditions,5,,R08,rejected,row"],
    ["malformed record", "conditions,6,,R00,rejected,row"],
    ["T6 stop before start", "medications,1,STOP,R05,flagged,value"],
    ["T1 mmol/mol", "observations,1,VALUE,R15,fixed,value"],
    ["T2 mg/dL", "observations,2,,R16,rejected,row"],
    ["not a number", "observations,3,,R17,rejected,row"],
    ["impossible HbA1c", "observations,4,,R18,rejected,row"],
    ["mislabelled unit", "observations,5,UNITS,R12,flagged,value"],
    ["real g/L", "observations,6,VALUE,R13,fixed,value"],
  ])("logs %s", (_name, line) => expect(log).toContain(line));

  it("writes no identity and no raw value to the outputs", () => {
    const all = readdirSync(out).filter((f) => !f.endsWith(".duckdb")).map((f) => readFileSync(join(out, f), "utf8")).join("\n");
    for (const secret of ["Zzfirst", "Zzlastname", "Zzstreet", "Zzcity", "999-00-0000", "ghost", "zzzz", "p1"]) {
      expect(all).not.toContain(secret);
    }
  });

  it("stops with a clear message and leaves no work files when a column is missing", async () => {
    const dir = mkdtempSync(join(root, "bad-"));
    writeData(dir, { ...CSV, medications: ["START,STOP,PATIENT", "2020-01-01,,p1"] });
    // A temporary folder of its own: other test files run at the same time and create work folders too.
    const temp = mkdtempSync(join(root, "tmp-"));
    for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temp);
    try {
      expect(tmpdir()).toBe(temp);
      await expect(runPipeline({ dataDir: dir, outDir: join(dir, "out"), vaultDir: join(dir, "vault") }))
        .rejects.toThrow("medications.csv is missing column(s): ENCOUNTER, CODE, DESCRIPTION");
      expect(readdirSync(temp)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("generic drug names", () => {
  it.each([
    ["24 HR Metformin hydrochloride 500 MG Extended Release Oral Tablet", ["metformin"]],
    ["Sodium Chloride 9 MG/ML Injectable Solution", ["sodium chloride"]],
    ["Calcium Carbonate 1250 MG Chewable Tablet", ["calcium carbonate"]],
    ["Metformin ER 500mg", ["metformin"]],
    ["metFORMIN HCl 850 MG", ["metformin"]],
    ["Glucophage XR 500 MG Oral Tablet", ["metformin"]],
    ["Janumet 50/1000", ["sitagliptin", "metformin"]],
    ["Acetaminophen/Hydrocodone", ["acetaminophen", "hydrocodone"]],
    ["Amoxicillin 250 MG / Clavulanate 125 MG Oral Tablet", ["amoxicillin", "clavulanate"]],
    ["NDA020503 200 ACTUAT Albuterol 0.09 MG/ACTUAT Metered Dose Inhaler [ProAir]", ["albuterol"]],
  ])("%s", (description, expected) => expect(ingredientsFromDescription(description)).toEqual(expected));
});
