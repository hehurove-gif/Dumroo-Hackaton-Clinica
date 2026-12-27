# Test plan

Last full run: 2026-12-27, Linux, Node 22.

## How to run

    npm test                  # 67 automated tests, invented data only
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
| Privacy | No identity or original id in any output, stable pseudonyms, vault location and damaged key, text answers never published | query, robustness |
| Dashboard | Groups under 10 hidden, GET only, local host names only, no file access, no echo of input | dashboard, security |

## Checks with the real dataset (run by hand)

| Check | Result |
|---|---|
| Rows per file, clean + rejected + removed = read | pass |
| Research question against a separate pandas script on the raw CSV files | 66 = 66 |
| 20,293 identity strings (6+ characters) searched in every output | none found |
| Birth dates rebuilt from dates and ages, before the date shift | 296 exact to the day |
| Same attack after the shift: 7-day window that holds the true birth date | 6 of 3,538, no better than chance |
| Full run, about 1.9 million rows | under a minute |

Run on an earlier version and not repeated since: 16 queries against a separate script, dashboard at
1200, 390 and 320 px, and `wrangler deploy --dry-run`.

## Defects found by these tests and fixed

1. A diagnosis description used by one patient could reach the dashboard.
2. A patient name in a drug description could become an "ingredient".
3. Text answers quoting the patient id were copied.
4. A code column accepted free text (now rule R26).
5. The dashboard accepted any host name.
6. Write methods were not refused as such.
7. Exact dates plus age at each event allowed rebuilding birth dates.
8. Text answers published sexual orientation and housing status.
9. "Metformin ER 500mg" was not recognized as metformin.
10. The README allowed Node 20, which cannot run the tests.

## Not tested

- Windows and macOS.
- The deployed Cloudflare page.
- Screen readers.
- Very large bad files (only the real dataset size).

## Known limits

- Several allowed queries can be subtracted to isolate fewer than 10 people (see README).
- A text answer naming a different patient, or a first name under 4 letters, is not detected.
