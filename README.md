# Mini Clinical Data Platform

Dumroo hackathon. TypeScript (Node) + DuckDB.

## Run

Requires Node 20 or newer.

    npm install
    npm run pipeline -- --data <folder> --out <folder>

`<folder>` must contain `patients.csv`, `conditions.csv`, `medications.csv` and `observations.csv`.

    npm test            # invented data only
    npm run typecheck

## Status

| Stage | State |
|---|---|
| Ingestion and row reconciliation | done |
| Normalization rules and rules report | done |
| Privacy layer (pseudonyms, `clean.duckdb`) | not yet |
| Query API and research question | not yet |

## Output

- `reject_log.csv`: file, record number (1 = first data row), column, rule, action, scope. No data values.
- `rules_report.md`: reconciliation and rows affected per rule, including zeros.

For every file, `read = clean + rejected + removed`, or the run fails. `scope=value` entries change
or flag one value and keep the row.

Raw and staging tables contain identities. They live in a temporary database outside the output
folder, deleted when the run ends, also on failure.

## Design

    CSV -> raw (all text) -> staging (validate) -> clean (normalize) -> [private -> Query API]

Lab units and thresholds are in `config/rules.json`; the drug lookup is in `config/drugs.json`.

## Assumptions and limits

- Dates are the calendar date as written; no time zone conversion.
- 10834-0 values labelled `g/L` but below 10 are treated as mislabelled `g/dL`.
- 33914-3 `mL/min` is unified to `mL/min/{1.73_m2}`.
- For a lab without a configured rule, mixed units keep the most frequent one; the rest are rejected.
- `config/drugs.json` maps the 161 RxNorm codes of the dataset. Unknown codes use a description-based fallback and are listed in the report.
- A CSV record with the wrong number of columns is rejected (R00).

## Data

Coherent Data Set, MITRE, CC BY 4.0. No data is included in this repository.
