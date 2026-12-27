# AI log

| Used for | What went wrong | What we changed or rejected |
|---|---|---|
| Inspecting the CSV files and planning | | |
| Writing ingestion and normalization | The new column `code` collided with the source `CODE` (DuckDB identifiers ignore case) | Renamed to `code_value`; caught by the tests |
| Generic drug names | The description-based fallback kept brand names and cut "sodium chloride" to "chloride" | Added a reviewed table for the 161 codes and fixed the fallback |
| Privacy layer and Query API | | Result checked against a separate script on the raw CSV files; identity strings searched in every output |
| Writing the test plan | Earlier code could publish a one-patient description or a name taken from a drug description, and the dashboard accepted any host name | Added tests that attack those paths and fixed each one |
