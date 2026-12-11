/** Shared text and URL checks for profile records. Import by subpath: `@blueyvatar/core/text`. */

const SEGMENTER = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null

/** User-visible characters (graphemes), so an emoji with a skin tone counts as one. Code points when Intl.Segmenter is missing. */
export function graphemeCount(s: string): number {
  if (!SEGMENTER) return [...s].length
  let n = 0
  for (const _ of SEGMENTER.segment(s)) n++
  return n
}

/** The first `max` graphemes of `s`. */
export function graphemeSlice(s: string, max: number): string {
  if (!SEGMENTER) return [...s].slice(0, max).join('')
  let out = ''
  let n = 0
  for (const { segment } of SEGMENTER.segment(s)) {
    if (n++ >= max) break
    out += segment
  }
  return out
}

/** Control and format characters, and the line and paragraph separators. */
export const CONTROL_RE = /[\p{Cc}\p{Cf}\u2028\u2029]/u

/** Whitespace, control, and format characters. A value containing one is not a single token. */
export const CONTROL_OR_SPACE_RE = /[\s\p{Cc}\p{Cf}\u2028\u2029]/u

/** The URL when `raw` parses as an https URL with a host and no credentials, else null. Callers trim and cap the length. */
export function parseHttpsUrl(raw: string): URL | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  return u.protocol === 'https:' && !u.username && !u.password && u.hostname ? u : null
}
