# AI log

| Used for | What went wrong | What we changed or rejected |
|---|---|---|
| Inspecting the CSV files and planning | | |
| Writing ingestion and normalization | The new column `code` collided with the source `CODE` (DuckDB identifiers ignore case) | Renamed to `code_value`; caught by the tests |
