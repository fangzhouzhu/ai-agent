export function buildQueryTokens(query: string): string[] {
  const baseTokens = query
    .toLowerCase()
    .split(/[\s，。！？；：\n\t]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  const tokens = new Set<string>(baseTokens);

  for (const token of baseTokens) {
    const normalized = token.replace(/[^\p{Script=Han}a-z0-9]/gu, "");
    if (normalized.length <= 1) continue;

    if (/[\p{Script=Han}]/u.test(normalized)) {
      for (let size = 2; size <= 3; size++) {
        if (normalized.length < size) continue;
        for (let index = 0; index <= normalized.length - size; index++) {
          tokens.add(normalized.slice(index, index + size));
        }
      }
    }
  }

  return [...tokens];
}

export function keywordScore(text: string, queryTokens: string[]): number {
  if (queryTokens.length === 0) return 0;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const token of queryTokens) {
    if (lower.includes(token)) hits++;
  }
  return hits / queryTokens.length;
}
