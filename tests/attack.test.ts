import { rmSync } from "node:fs";
import { expect, it } from "vitest";
import { families, findLeaks } from "../src/attack.ts";
import { folder, person, run } from "./helpers.ts";

// All data below is invented: 10 patients with HbA1c 6.0 and 1 with 5.8.
it("finds two allowed queries that isolate one patient", async () => {
  const ids = Array.from({ length: 11 }, (_, i) => `p${i}`);
  const dir = folder({
    patients: ids.map((id) => person(id)),
    conditions: ids.map((id) => `2019-01-01,,${id},e,44054006,x`),
    medications: ids.map((id) => `2020-01-01,,${id},e,860975,Metformin`),
    observations: ids.map((id, i) => `2020-02-01,${id},e,4548-4,x,${i ? "6.0" : "5.8"},%,numeric`),
  });
  const { database } = await run(dir);
  const base = { type: "cohort", diagnosis: "44054006", drug: "metformin", minAge: 18,
    lab: "4548-4", operator: "gt", value: 5.7 } as const;
  const { answered, leaks } = await findLeaks(database, families(base));
  expect(answered).toBeGreaterThan(0);
  expect(leaks[0]).toMatchObject({ isolated: 1, wideCount: 11, narrowCount: 10 });
  expect(leaks.every((l) => l.isolated >= 1 && l.isolated <= 9)).toBe(true);
  expect(JSON.stringify(leaks)).not.toMatch(/p\d/);
  rmSync(dir, { recursive: true, force: true });
});
