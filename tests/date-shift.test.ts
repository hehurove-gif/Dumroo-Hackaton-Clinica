import { rmSync } from "node:fs";
import { expect, it } from "vitest";
import { folder, person, run, select } from "./helpers.ts";

// All data below is invented.
it("moves every date of a patient by the same hidden offset", async () => {
  const dir = folder({
    patients: [person("p1")],
    conditions: ["2020-01-01,2020-02-01,p1,e,111,x"],
    medications: ["2020-01-11T10:00:00Z,,p1,e,860975,Metformin"],
    observations: ["2020-03-01T10:00:00Z,p1,e,4548-4,x,6,%,numeric"],
  });
  const { database } = await run(dir);
  const [row] = await select<Record<string, number>>(database, `SELECT
      date_diff('day', DATE '2020-01-01', c.start_date)::INT AS a,
      date_diff('day', DATE '2020-02-01', c.stop_date)::INT AS b,
      date_diff('day', DATE '2020-01-11', m.start_date)::INT AS d,
      date_diff('day', DATE '2020-03-01', o.obs_date)::INT AS e
    FROM conditions c, medications m, observations o`);
  const shift = row!.a!;
  expect(shift).not.toBe(0);
  expect(Math.abs(shift)).toBeLessThanOrEqual(365);
  expect([row!.b, row!.d, row!.e]).toEqual([shift, shift, shift]);
  rmSync(dir, { recursive: true, force: true });
});
