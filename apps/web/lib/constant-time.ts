import { timingSafeEqual } from 'node:crypto'

/** Constant-time equality for two buffers. Different lengths are unequal (timingSafeEqual itself throws on them). */
export function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}
