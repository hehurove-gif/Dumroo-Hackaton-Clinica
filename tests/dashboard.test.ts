import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runPipeline } from "../src/pipeline.ts";
import { createDashboard } from "../src/server.ts";

// All data below is invented: 10 patients share one diagnosis, 1 has a rare one.
const root = mkdtempSync(join(tmpdir(), "dash-"));
const out = join(root, "out");
let server: ReturnType<typeof createDashboard>;
let base: string;

beforeAll(async () => {
  const patients = ["Id,BIRTHDATE,DEATHDATE,SSN,DRIVERS,PASSPORT,PREFIX,FIRST,LAST,SUFFIX,MAIDEN,BIRTHPLACE,ADDRESS,CITY,COUNTY,ZIP,LAT,LON"];
  const conditions = ["START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION"];
  for (let i = 0; i < 10; i++) {
    patients.push(`p${i},1970-01-01,,,,,,,,,,,,,,,,`);
    conditions.push(`2020-01-01,,p${i},e,111,Common condition`);
  }
  conditions.push("2020-01-01,,p0,e,222,Rare condition");
  const files = { patients, conditions, medications: ["START,STOP,PATIENT,ENCOUNTER,CODE,DESCRIPTION"],
    observations: ["DATE,PATIENT,ENCOUNTER,CODE,DESCRIPTION,VALUE,UNITS,TYPE"] };
  for (const [name, lines] of Object.entries(files)) writeFileSync(join(root, `${name}.csv`), lines.join("\n") + "\n");
  await runPipeline({ dataDir: root, outDir: out, vaultDir: join(root, "vault") });
  server = createDashboard(out);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); rmSync(root, { recursive: true, force: true }); });

it("never lists a group below 10 patients", async () => {
  const data = await (await fetch(`${base}/snapshot.json`)).json();
  expect(data.diagnoses).toEqual([{ label: "Common condition", count: 10 }]);
  expect(JSON.stringify(data)).not.toContain("Rare condition");
});

it("answers, refuses and rejects through HTTP", async () => {
  const ask = async (q: string) => (await fetch(`${base}/api/query?${q}`)).json();
  expect(await ask("type=diagnosis&code=111")).toEqual({ status: "ok", count: 10 });
  expect(await ask("type=diagnosis&code=222")).toEqual({ status: "refused", reason: "small_count" });
  expect(await ask("type=lab&code=4548-4&op=gt&value=")).toEqual({ error: "Invalid number" });
});

it("serves the page and its stylesheet", async () => {
  for (const [path, type] of [["/", "text/html"], ["/simple.min.css", "text/css"]]) {
    const response = await fetch(base + path);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(type);
  }
});

it("includes a copy button for the setup commands", async () => {
  const page = await (await fetch(base + "/")).text();
  expect(page).toContain('id="copy-commands"');
  expect(page).toContain('class="copy-icon"');
  expect(page).toContain('aria-label="Copiar comandos"');
  expect(page).toContain('id="commands"');
  expect(page).toContain("navigator.clipboard");
});
