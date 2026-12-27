/** SQL fragments shared by the normalization steps. */
export const text = (column: string): string => `nullif(trim(${column}), '')`;

/** R01: take YYYY-MM-DD exactly as written (no time zone conversion). NULL if unreadable. */
export const calendarDate = (column: string): string =>
  `CASE WHEN regexp_full_match(trim(${column}), '\\d{4}-\\d{2}-\\d{2}([T ].*)?')
   THEN try_cast(substr(trim(${column}), 1, 10) AS DATE) END`;

export const hasTime = (column: string): string => `length(trim(${column})) > 10`;
