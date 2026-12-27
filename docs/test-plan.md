# Test plan

Last full run: 2026-12-27, Linux, Node 22.24 and 22.12.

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

| 126 queries on 6 random patient subsets (300 to 1,800), with repeated rows and unknown patients, against pandas | 0 differences |
| Dashboard in Chrome at 1200, 390 and 320 px, light and dark, four query types | no errors or overflow |
| Published static page: shows the answer, hides the query form | pass |
| `wrangler deploy --dry-run` | pass |
| Hostile folders: empty, semicolon, Latin-1, unclosed quote, 3 MB line, SQL text in data, missing file | stop with a message, or log the rows |

A file that cannot be parsed at all (unclosed quote, line over 2 MB) stops the whole run.
Rows that are not valid UTF-8 are rejected as R00.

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
- The deployed Cloudflare page (only a dry run).
- Screen readers.
- Very large bad files (only the real dataset size).

## Known limits

- Several allowed queries can be subtracted to isolate fewer than 10 people (see README).
- A text answer naming a different patient, or a first name under 4 letters, is not detected.
