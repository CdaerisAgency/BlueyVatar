/** A positive integer from an env value, or `fallback` when it is unset, not an integer, or not positive. */
export function posInt(v: string | undefined, fallback: number): number {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : fallback
}
