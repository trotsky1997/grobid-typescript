export function normalizeDateFallback(raw: string | undefined) {
  if (!raw) return undefined;
  const yearMatch = /\b((?:19|20)\d{2})\b/.exec(raw);
  if (!yearMatch) return undefined;
  return { raw, year: Number(yearMatch[1]) };
}
