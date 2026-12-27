# Test plan

Last full run: 2026-12-27, Linux, Node 22.

## How to run

    npm test                  # 63 automated tests, invented data only
    npm run typecheck
    npm run demo:bad-inputs   # the six bad inputs, as a table

## Automated

| Area | What is checked | File in tests/ |
|---|---|---|
| Ingestion | Reconciliation per file, duplicates, malformed records, missing files and columns, no work files left | pipeline, robustness |
| File formats | Header only, BOM, CRLF, header case, multi-line values, extra columns, folder with spaces, quotes and accents | robustness |
| Rules and boundaries | Dates (future, before birth, time zone, impossible), 29 February and 90+ ages, non-finite numbers, invalid codes, units | pipeline, robustness |
| Bad inputs T1-T6 | The six cases in `tests/bad_inputs/` | bad-inputs |
| Query API | Same day, threshold, age 18, diagnosis filter, 9 refused and 10 answered, zero refused, invalid parameters | query, robustness |
| Privacy | No identity or original id in any output, stable pseudonyms, vault location and damaged key, identity hidden in free text | query, robustness |
| Dashboard | Groups under 10 hidden, GET only, local host names only, no file access, no echo of input | dashboard, security |

## Checks with the real dataset (run by hand)

| Check | Result |
|---|---|
| Rows per file, clean + rejected + removed = read | pass |
| Research question against a separate script on the raw CSV files | 66 = 66 |
| 16 queries (diagnosis, drug, lab, cohort, refusals) against the same kind of script | 16 of 16 |
| 20,309 identity strings searched in clean.duckdb, reject_log.csv and rules_report.md | none found |
| Full run, about 1.9 million rows, 2 CPU cores | about 25 s |
| Dashboard live and static, 1200, 390 and 320 px, light and dark | 30 of 30 |
| `wrangler deploy --dry-run`, `npm audit`, secret search | pass, 0 vulnerabilities, none |

## Defects found by these tests and fixed

1. A diagnosis description used by one patient could reach the dashboard.
2. A patient name in a drug description could become an "ingredient".
3. Text answers quoting the patient id were copied.
4. A code column accepted free text (now rule R27).
5. The dashboard accepted any host name.
6. Write methods were not refused as such.

## Not tested

- Windows and macOS.
- The deployed Cloudflare page.
- Screen readers.
- Very large bad files (only the real dataset size).

## Known limits

- Several allowed queries can be subtracted to isolate fewer than 10 people (see README).
- A text answer naming a different patient, or a first name under 4 letters, is not detected.
