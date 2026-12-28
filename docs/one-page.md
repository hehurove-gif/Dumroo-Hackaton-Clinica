# Mini Clinical Data Platform: design, limits and AI log

## Design

`CSV -> raw (text) -> staging (validate) -> clean (normalize) -> private database -> count-only queries` (TypeScript, DuckDB).

- Every row ends as clean, rejected or removed, and the totals must match or the run fails.
- Units, drug names and the research question are configuration. No patient ids or answers are in the code.
- Identity lives only in a temporary database, deleted after the run. The output has keyed pseudonyms, age at each event, numeric results, and no text answers.
- Each patient's dates move by one secret offset. Order and intervals stay, so the answer does not change (66 on the given data).

The date shift came from attacking our own output: exact dates plus ages gave away 296 birth dates. It follows "Shift and Truncate" (Hripcsak et al., JAMIA 2016), without truncating.

## Several queries that reveal one person

Refusing counts under 10 is not enough: HbA1c > 5.7 gives 1,400 patients and > 5.8 gives 1,396, so subtracting them isolates 4. In order of effort, we would:

1. Allow only a fixed list of cut points and ages, far enough apart.
2. Before answering, compare the matching patient set with every set already answered to that user, and refuse if they differ by 1 to 9 patients.
3. Require accounts, keep an audit log and limit queries per user.
4. For open access, add calibrated noise (differential privacy) with a total budget, accepting inexact counts.

Step 2 fails if users share answers, so it needs steps 1 and 3 too.

## Our own feature: attack demo

`npm run demo:attack` subtracts allowed answers and lists the pairs that isolate 1 to 9 patients. The idea came from our checks: 70 patients with high HbA1c on any date against 66 after metformin isolates 4. It measures the problem; it does not block it.

## Limits

- Shifted dates are still dates: this is not HIPAA Safe Harbor. Events tied to a known calendar date can narrow an offset.
- Someone who already knows a patient's history could recognize its ages and event order.
- Drug codes outside the table rely on parsing the description; an unlisted brand name is not recognized.
- eGFR in mL/min is treated as per 1.73 m2 (an assumption).

## Left out, and why

- A defence against combined queries: not required. The attack demo only detects them.
- Text results and demographics: no query needs them, and they add risk.
- Date-range truncation: it would change the answer.
- Accounts and hosted queries: the database stays on the machine.

## AI log

AI used: Claude. It wrote the code, tests and documents here. The answer was recomputed with a separate pandas script.

| Used for | What it got wrong | What changed |
|---|---|---|
| Ingestion and rules | New column `code` collided with `CODE` | Renamed; caught by tests |
| Drug names | Kept brand names, cut "sodium chloride" to "chloride", read "Metformin ER 500mg" as "metformin er" | Table for 161 codes, fixed parser, tests |
| Privacy | Published a one-patient description; kept exact dates beside ages; published social text answers | Threshold on labels, date shift, no text |
| Documentation | Said no demographics were published; said Node 20 was enough | Corrected both |
