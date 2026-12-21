/** SQL expression that yields a column only when its stored byte length is within `maximum`, else NULL. */
export function boundedSqlText(column: string, maximum: number): string {
    return `CASE WHEN length(CAST(${column} AS BLOB))<=${maximum} THEN ${column} ELSE NULL END`;
}

/** Like `boundedSqlText`, and also NULL unless the stored value has SQL type text. */
export function boundedSqlString(column: string, maximum: number): string {
    return `CASE WHEN typeof(${column})='text' AND length(CAST(${column} AS BLOB))<=${maximum} THEN ${column} ELSE NULL END`;
}
