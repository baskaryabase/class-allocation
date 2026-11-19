/**
 * SQLite has no array columns, so lists of integers (non-teaching periods,
 * the periods an absence covers) are stored as JSON and read back here.
 * Anything that is not an array of integers reads as empty rather than throwing:
 * a hand-edited database should degrade, not take the page down.
 */
export function toIntArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is number => typeof v === 'number' && Number.isInteger(v));
}
