/** Pull the break number from titles like "CHARACTER BREAK #333" or "Char break # 334 🔥". */
export function parseBreakNumber(text: string): number | null {
  const matches = [...text.matchAll(/#\s*(\d{1,7})\b/g)];
  if (matches.length === 0) return null;
  const value = Number(matches[matches.length - 1][1]);
  if (!Number.isInteger(value) || value < 1) return null;
  return value;
}

export function breakLabel(breakNumber: number) {
  return `#${breakNumber}`;
}
