# Mini Clinical Data Platform: design, limits and AI log

## Design

`CSV -> raw (text) -> staging (validate) -> clean (normalize) -> private database -> count-only queries` (TypeScript, DuckDB).

- Every row ends as clean, rejected or removed; the totals must match or the run fails.
- Units, drug names and the question are configuration; no patient ids or answers are in the code.
- Identity lives only in a temporary database. The output has keyed pseudonyms, ages, numbers and no text answers.
- Each patient's dates move by one secret offset, so the answer does not change (66 on the given data). Added because our own output gave away 296 birth dates ("Shift and Truncate", Hripcsak et al., 2016).

## Several queries that reveal one person

Counts under 10 are refused, but HbA1c > 5.7 (1,400 patients) minus > 5.8 (1,396) isolates 4. In order of effort, we would:

1. Allow only a fixed list of cut points and ages, far apart.
2. Refuse sets that differ by 1 to 9 patients from one already answered to that user.
3. Require accounts, audit logs and query limits (users may share answers).
4. For open access, add noise (differential privacy) with a total budget.

## Our own feature: attack demo

`npm run demo:attack` lists pairs of allowed answers whose difference isolates 1 to 9 patients. Idea: our counts of 70 (high HbA1c on any date) and 66 (after metformin) isolate 4. It detects, it does not block.

## Limits

- Shifted dates are still dates (not HIPAA Safe Harbor); events on known calendar dates can narrow an offset.
- Knowing a patient's history could let someone recognize their ages and event order.
- eGFR in mL/min is assumed per 1.73 m2. Unlisted brand names in new drug codes are not recognized.

## Left out, and why

- Blocking combined queries: not required.
- Text results and demographics: not needed by any query, and risky.
- Date truncation would change the answer. No hosting: data stays on the machine.

## AI log

AI used: Claude, for code, tests and documents. The answer was rechecked with a separate pandas script.

| Used for | What it got wrong | What changed |
|---------------|-------------------------------------|-----------------------------|
| Ingestion | New column `code` collided with `CODE` | Renamed; caught by tests |
| Drug names | Kept brands; cut "sodium chloride" | Table and fixed parser |
| Privacy | Exposed a rare diagnosis, birth dates, social text | Label threshold, date shift, no text |
| Documentation | Wrong claims on demographics, Node 20 | Corrected |
| Setup | Placeholder path; hidden error | Fixed after a Windows run |
