# Mini Clinical Data Platform

Dumroo hackathon. TypeScript (Node) + DuckDB.

## Run

Requires Node 22.12 or newer.

    npm install

Copy the four CSV files into the `data` folder (Git ignores its contents), then:

    npm run pipeline -- --data data --out out
    npm run dashboard

Any other folder works too:

    npm run pipeline -- --data <folder> --out <folder> [--vault <folder>]

Replace each `<folder>` with a real path, in quotes if it has spaces. For example, in PowerShell:

    npm run pipeline -- --data "C:\Users\me\Desktop\csv" --out out

It builds the private database and prints the answer to the research question (`config/research.json`).

`<folder>` must contain `patients.csv`, `conditions.csv`, `medications.csv` and `observations.csv`.

    npm test            # invented data only, see docs/test-plan.md
    npm run demo -- --data <folder>   # research question, then the bad inputs
    npm run demo:bad-inputs
    npm run typecheck

## Status

| Stage | State |
|---|---|
| Ingestion and row reconciliation | done |
| Normalization rules and rules report | done |
| Privacy layer (pseudonyms, `clean.duckdb`) | done |
| Query API and research question | done |

## Query API

Read-only, no free SQL, counts of distinct patients only. Counts below 10 (zero included) are refused.

    npm run query -- diagnosis --db out/clean.duckdb --code 44054006
    npm run query -- lab --db out/clean.duckdb --code 4548-4 --op gt --value 5.7
    npm run query -- drug --db out/clean.duckdb --drug metformin
    npm run query -- diagnosis --db out/clean.duckdb --code 1    # under 10 patients: refused
    npm run query -- cohort --db out/clean.duckdb --diagnosis 44054006 --drug metformin --min-age 18 --lab 4548-4 --op gt --value 5.7

## Our own feature: attack demo

    npm run demo:attack -- --out out   # after the pipeline

It asks the Query API many allowed questions (nearby cut points and ages) and lists the pairs whose counts differ
by 1 to 9 patients. The idea came from our own checks: "high HbA1c on any date" gave 70 patients and "after
metformin" gave 66, so subtracting them isolates 4, although both counts pass the threshold. It is an internal
check for whoever holds the data. It prints small differences, so do not publish its output. It never prints
identities.

## Dashboard

    npm run dashboard                 # live queries, http://localhost:8787
    npm run snapshot                  # precomputed counts for publishing
    npx wrangler deploy               # publishes web/public to Cloudflare Workers

The page follows the four stages: ingestion (row totals and everything discarded, with the reason), normalization
(every rule), privacy and the Query API. The entry-by-entry reject log is shown only by the local dashboard.

Run the pipeline with `--out out` first, or pass `--out <folder>`. The page uses [Simple.css](https://simplecss.org/) (MIT, copied into `web/public`). The published page is static: it has
no database and no query form. Publishing several counts lets a reader compare them, so the snapshot
holds only the research question, the largest groups and row totals.

## Output

- `clean.duckdb`: pseudonymized tables, age at each event instead of birth date. No names, addresses,
  identifiers, demographic columns, event descriptions or text answers (R25).
- `reject_log.csv`: file, record number (1 = first data row), column, rule, action, scope. No data values.
- `rules_report.md`: reconciliation, and for each rule what it does, why, and rows affected (zeros included).

For every file, `read = clean + rejected + removed`, or the run fails. `scope=value` entries change
or flag one value and keep the row.

Raw and staging tables contain identities. They live in a temporary database outside the output
folder, deleted when the run ends, also on failure.

## Design

    CSV -> raw (all text) -> staging (validate) -> clean (normalize) -> [private -> Query API]

Lab units and thresholds are in `config/rules.json`; the drug lookup is in `config/drugs.json`.

## Privacy

Pseudonyms are a keyed SHA-256 of the original value. The key lives in `vault/`, outside the output
and the repository; the same key gives the same pseudonyms.

Limits:

- All dates of a patient are shifted by the same secret offset (1 to 365 days, either direction). Order and
  intervals are kept, so the research answer does not change. Ages are computed before shifting.
  Shifted dates are still dates, so this is not HIPAA Safe Harbor.
- A shift does not hide events tied to a known calendar date (an outbreak, the last day of the export),
  which can narrow a patient's offset.
- Several allowed queries can be subtracted to isolate fewer than 10 people. The threshold alone does not
  stop this. How we would handle it is in [docs/one-page.md](docs/one-page.md); it is not implemented.
- `PAYER` is not copied.

## Assumptions and limits

- Dates are the calendar date as written; no time zone conversion.
- Someone born on 29 February completes a year on 28 February in other years.
- 10834-0 values labelled `g/L` but below 10 are treated as mislabelled `g/dL`.
- 33914-3 `mL/min` is unified to `mL/min/{1.73_m2}`.
- For a lab without a configured rule, mixed units keep the most frequent one; the rest are rejected.
- `config/drugs.json` maps the 161 RxNorm codes of the dataset. Unknown codes use a description-based fallback (with a short list of
  metformin brand names) and are listed in the report.
- A CSV record with the wrong number of columns is rejected (R00).

## Documents

- [Design, limits and AI log](docs/one-page.md)
- [Test plan](docs/test-plan.md)

## Data

Coherent Data Set, MITRE, CC BY 4.0. No data is included in this repository.
