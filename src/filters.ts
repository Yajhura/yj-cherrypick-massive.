/** Lowercase hex prefixes of the Hash filter: split on spaces, commas or semicolons; non-hex tokens are dropped. */
export function hashTokens(hash: string): string[] {
  return hash
    .split(/[\s,;]+/)
    .filter((t) => t.length > 0 && /^[0-9a-f]+$/i.test(t))
    .map((t) => t.toLowerCase());
}

export interface DateFallbackQuery {
  hash?: string;
  since?: string;
  until?: string;
}

/**
 * True when a Hash filter found nothing inside a date range, so the dates should be
 * cleared and the list reloaded. Other filters never clear the dates.
 */
export function shouldClearDates(query: DateFallbackQuery, resultCount: number): boolean {
  const hasDates = Boolean(query.since?.trim() || query.until?.trim());
  return resultCount === 0 && hasDates && hashTokens(query.hash ?? "").length > 0;
}
