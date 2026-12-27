import { expect, it } from "vitest";
import { checkBadInputs } from "../src/bad-inputs-demo.ts";

it("handles T1 to T6 from tests/bad_inputs", async () => {
  const checks = await checkBadInputs();
  expect(checks.filter((c) => !c.passed)).toEqual([]);
  expect(checks).toHaveLength(6);
});
