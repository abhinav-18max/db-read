/**
 * Serialize a query result, dropping trailing rows/documents until the JSON fits in maxBytes.
 * Keeps an oversized result from flooding the MCP client's context.
 */
export function serializeWithinLimit(result: object, maxBytes: number): string {
  const full = JSON.stringify(result, null, 2);
  if (Buffer.byteLength(full, "utf8") <= maxBytes) {
    return full;
  }

  const record = result as Record<string, unknown>;
  const listKey = Array.isArray(record.rows) ? "rows" : Array.isArray(record.documents) ? "documents" : null;
  const countKey = listKey === "rows" ? "rowCount" : "count";

  if (!listKey) {
    return JSON.stringify({ error: `Result exceeds the ${maxBytes}-byte limit and cannot be truncated.` });
  }

  const items = record[listKey] as unknown[];
  const build = (n: number) => JSON.stringify({
    ...record,
    [listKey]: items.slice(0, n),
    [countKey]: n,
    truncated: true,
    truncatedReason: `Result exceeded maxResultBytes (${maxBytes}).`
  }, null, 2);

  // Largest n whose serialization fits.
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(build(mid), "utf8") <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return build(low);
}
