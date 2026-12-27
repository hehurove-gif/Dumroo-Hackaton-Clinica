import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runPipeline } from "../src/pipeline.ts";
import { runQuery } from "../src/query.ts";
import { HEADERS, folder, person, run, select } from "./helpers.ts";

const log = (outDir: string) => readFileSync(join(outDir, "reject_log.csv"), "utf8");
const counts = (rows: { file: string; read: number; clean: number }[]) =>
  Object.fromEntries(rows.map((r) => [r.file, [r.read, r.clean]]));

describe("file formats", () => {
  it("accepts header-only files", async () => {
    const { rows } = await run(folder());
    expect(counts(rows).patients).toEqual([0, 0]);
  });

  it("accepts BOM, CRLF, lower-case headers and quoted multi-line values", async () => {
    const dir = folder();
    writeFileSync(join(dir, "patients.csv"), `\uFEFF${HEADERS.patients}\r\n${person("p1")}\r\n`);
    writeFileSync(join(dir, "conditions.csv"),
      `${HEADERS.conditions.toLowerCase()}\r\n2020-01-01,,p1,e,111,"two\r\nlines, with comma"\r\n`);
    const { rows } = await run(dir);
    expect(counts(rows).conditions).toEqual([1, 1]);
  });

  it("ignores extra columns, even with names the pipeline uses inside", async () => {
    const dir = folder({ patients: [person("p1")] });
    writeFileSync(join(dir, "conditions.csv"),
      `${HEADERS.conditions},k,row_num,row_hash,copy_num\n2020-01-01,,p1,e,111,x,1,2,3,4\n`);
    const { rows } = await run(dir);
    expect(counts(rows).conditions).toEqual([1, 1]);
  });

  it("logs records with too few or too many fields", async () => {
    const dir = folder({ patients: [person("p1")],
      conditions: ["a,b", "2020-01-01,,p1,e,111,x", "2020-01-01,,p1,e,111,x,extra"] });
    const { rows, outDir } = await run(dir);
    expect(counts(rows).conditions).toEqual([3, 1]);
    expect(log(outDir)).toContain("conditions,1,,R00");
    expect(log(outDir)).toContain("conditions,3,,R00");
  });

  it("works in a folder with spaces, quotes and accents", async () => {
    const dir = folder({ patients: [person("p1")] }, "it's datos clínicos ");
    expect(counts((await run(dir)).rows).patients).toEqual([1, 1]);
  });

  it("names every missing file", async () => {
    const dir = folder();
    rmSync(join(dir, "patients.csv"));
    rmSync(join(dir, "observations.csv"));
    await expect(run(dir)).rejects.toThrow("patients.csv, observations.csv");
  });

  it("refuses a damaged vault key", async () => {
    const dir = folder();
    await run(dir);
    writeFileSync(join(dir, "vault", "key.hex"), "short");
    await expect(run(dir)).rejects.toThrow("vault key is damaged");
  });

  it("removes the database of an earlier run when the new run fails", async () => {
    const dir = folder();
    const { database, outDir } = await run(dir);
    rmSync(join(dir, "patients.csv"));
    await expect(runPipeline({ dataDir: dir, outDir, vaultDir: join(dir, "vault") })).rejects.toThrow();
    expect(() => readFileSync(database)).toThrow();
  });
});

describe("boundaries", () => {
  it("handles dates: future, before birth, as written with time zone", async () => {
    const dir = folder({ patients: [person("p1"), person("p2", "2030-01-01")],
      conditions: ["2027-01-01,,p1,e,1,x", "1969-12-31,,p1,e,2,x", "1970-01-01T23:30:00-06:00,,p1,e,3,x",
        "2020-13-01,,p1,e,4,x", "01/02/2020,,p1,e,5,x", ",,p1,e,6,x", "1970-01-02,,p1,e,7,x"] });
    const { outDir, database } = await run(dir);
    for (const line of ["patients,2,,R03", "conditions,1,,R03", "conditions,2,,R03",
      "conditions,4,,R02", "conditions,5,,R02", "conditions,6,,R07"]) expect(log(outDir)).toContain(line);
    // Dates are shifted, so the written day is checked against the next day of the same patient.
    expect(await select(database, `SELECT date_diff('day', a.start_date, b.start_date)::INT AS d
      FROM conditions a, conditions b WHERE a.code = '3' AND b.code = '7'`)).toEqual([{ d: 1 }]);
  });

  it("counts completed years, also for 29 February, and groups 90+", async () => {
    const dir = folder({ patients: [person("leap", "2004-02-29"), person("old", "1920-05-05")],
      conditions: ["2022-02-27,,leap,e,1,x", "2022-03-01,,leap,e,2,x", "2020-01-01,,old,e,3,x"] });
    const { database } = await run(dir);
    expect(await select(database, "SELECT code, age_at_event::INT AS age FROM conditions ORDER BY code"))
      .toEqual([{ code: "1", age: 17 }, { code: "2", age: 18 }, { code: "3", age: 90 }]);
  });

  it("rejects non-finite numbers and codes that are not codes", async () => {
    const obs = (value: string, code = "4548-4") => `2020-01-01,p1,e,${code},x,${value},%,numeric`;
    const dir = folder({ patients: [person("p1")],
      observations: [obs("NaN"), obs("inf"), obs("-1"), obs("21"), obs("20"), obs("5", "John Smith")] });
    const { outDir, rows } = await run(dir);
    for (const line of ["observations,1,,R17", "observations,2,,R17", "observations,3,,R18",
      "observations,4,,R18", "observations,6,,R26"]) expect(log(outDir)).toContain(line);
    expect(counts(rows).observations).toEqual([6, 1]);
  });

  it("keeps one unit for a lab without a rule", async () => {
    const obs = (day: number, unit: string) => `2020-01-0${day},p1,e,9999-9,x,1,${unit},numeric`;
    const { database } = await run(folder({ patients: [person("p1")],
      observations: [obs(1, "mg"), obs(2, "mg"), obs(3, "g")] }));
    expect(await select(database, "SELECT DISTINCT unit FROM observations")).toEqual([{ unit: "mg" }]);
  });
});

describe("identity hidden in other columns", () => {
  const who = "0000-1111,1970-01-01,,999-12-3456,,,,Zyxfirst,Zyxlast,,,,12 Zyxstreet,,,,,";

  it("never publishes a description that only one patient has", async () => {
    const patients = [who];
    const conditions = ["2020-01-01,,0000-1111,e,111,AAA Zyxlast private note"];
    for (let i = 0; i < 10; i++) {
      patients.push(person(`p${i}`));
      conditions.push(`2020-01-01,,p${i},e,111,Shared name`);
    }
    const { database } = await run(folder({ patients, conditions }));
    expect(await select(database, "SELECT label FROM diagnosis_labels")).toEqual([{ label: "Shared name" }]);
  });

  it("does not turn a name in a drug description into an ingredient", async () => {
    const { database, outDir } = await run(folder({ patients: [who],
      medications: ["2020-01-01,,0000-1111,e,123,Zyxlast special mix"] }));
    expect(await select(database, "SELECT ingredient, source FROM drug_ingredients"))
      .toEqual([{ ingredient: null, source: "unresolved" }]);
    expect(readFileSync(join(outDir, "rules_report.md"), "utf8").toLowerCase()).not.toContain("zyxlast");
  });

  it("publishes no text answers", async () => {
    const answer = (text: string) => `2020-01-01,0000-1111,e,1-1,x,${text},,text`;
    const { database, outDir } = await run(folder({ patients: [who],
      observations: [answer("lives at 12 zyxstreet"), answer("Homeless")] }));
    expect(await select(database, "SELECT column_name FROM (DESCRIBE observations) WHERE column_name = 'value_text'"))
      .toEqual([]);
    expect(readFileSync(database, "latin1")).not.toContain("Homeless");
    expect(readFileSync(join(outDir, "rules_report.md"), "utf8")).toContain("| R25 |");
  });
});

describe("query parameters", () => {
  it.each([
    [{ type: "lab", code: "4548-4", operator: "; DROP TABLE patients", value: 1 }, "Invalid operator"],
    [{ type: "lab", code: "4548-4", operator: "constructor", value: 1 }, "Invalid operator"],
    [{ type: "lab", code: "4548-4", operator: "gt", value: Infinity }, "Invalid number"],
    [{ type: "diagnosis", code: "" }, "Invalid code"],
    [{ type: "drug", drug: "a".repeat(500) }, "Invalid ingredient"],
    [{ type: "rows" }, "Unknown query"],
  ])("rejects %o", async (query, message) => {
    await expect(runQuery("unused", query as never)).rejects.toThrow(message);
  });
});
