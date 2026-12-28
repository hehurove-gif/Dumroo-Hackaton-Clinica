import { runQuery, type Operator, type Query } from "./query.ts";

/** Two allowed queries whose counts differ by fewer than 10 patients. */
export interface Leak { wide: Query; wideCount: number; narrow: Query; narrowCount: number; isolated: number }

type Cohort = Extract<Query, { type: "cohort" }>;

/**
 * Lists of queries ordered from widest to narrowest. Inside a list every query selects a subset
 * of the one before it, so subtracting two counts counts exactly the patients in between.
 */
export function families(base: Cohort): Query[][] {
  // Whole tenths, so that 5.7 + 0.1 does not become 5.800000000000001.
  const cuts = Array.from({ length: 11 }, (_, i) => (Math.round(base.value * 10) + i - 2) / 10);
  const ages = Array.from({ length: 48 }, (_, i) => base.minAge + i);
  const lower = base.operator === "lt" || base.operator === "lte";
  const ordered = lower ? [...cuts].reverse() : cuts;
  const operator: Operator = base.operator;
  return [
    ordered.map((value) => ({ type: "lab", code: base.lab, operator, value })),
    ordered.map((value) => ({ ...base, value })),
    ages.map((minAge) => ({ ...base, minAge })),
  ];
}

/**
 * Uses only what a researcher can see: the answers of the Query API. Refused queries give no number.
 * Returns the pairs that isolate 1 to 9 patients, smallest group first.
 */
export async function findLeaks(databasePath: string, lists: Query[][]) {
  const leaks: Leak[] = [];
  let answered = 0;
  for (const list of lists) {
    const known: { query: Query; count: number }[] = [];
    for (const query of list) {
      const answer = await runQuery(databasePath, query);
      if (answer.status === "ok") known.push({ query, count: answer.count });
    }
    answered += known.length;
    known.forEach((wide, i) => {
      for (const narrow of known.slice(i + 1)) {
        const isolated = wide.count - narrow.count;
        if (isolated > 0 && isolated < 10) {
          leaks.push({ wide: wide.query, wideCount: wide.count, narrow: narrow.query, narrowCount: narrow.count, isolated });
        }
      }
    });
  }
  return { answered, leaks: leaks.sort((a, b) => a.isolated - b.isolated) };
}
