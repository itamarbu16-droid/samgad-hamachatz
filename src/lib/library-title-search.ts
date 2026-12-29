function normalize(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("he")
    .replace(/\p{M}/gu, "")
    .replace(/[׳״'’“”"]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Catalog search does not read files or expose document text. */
export function libraryTitleMatch(input: string, fields: readonly string[]): boolean {
  const terms = normalize(input).split(/\s+/u).filter(Boolean);
  if (!terms.length) return false;
  const normalized = fields.map(normalize);
  return terms.every(term => normalized.some(field => field.includes(term)));
}
