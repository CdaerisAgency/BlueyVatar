/**
 * Header image rules that do not need an image decoder (issue #289): the plan gate, the alt text
 * check, and the record shape. The header uses the same plan gate as the gallery (lib/gallery.ts).
 * Image processing is in lib/header-image.ts.
 */
import { HEADER_ALT_MAX } from '@blueyvatar/core/profile-header'
import { resolvePlan } from './plan'
import { graphemeCount } from './records'
import type { Check } from './check'
import type { BlobRef } from './repo'

export const HEADER_PLUS_MESSAGE = 'A header image is part of the Plus plan.'

export const isPlus = async (did: string): Promise<boolean> => (await resolvePlan(did)) === 'plus'

/** Alt text is required for a header: one to 300 characters, and under the lexicon byte limit. */
export function headerAltCheck(raw: string): Check<string> {
  const v = raw.trim()
  if (!v) return { ok: false, error: 'Describe the header image in the alt text box. It is required.' }
  if (graphemeCount(v) > HEADER_ALT_MAX) return { ok: false, error: `Alt text can be at most ${HEADER_ALT_MAX} characters.` }
  if (new TextEncoder().encode(v).length > 3000) return { ok: false, error: 'The alt text is too long.' }
  return { ok: true, value: v }
}

/** The `headerImage` value for the profile record. `labels` is the rating's self-label union, absent for G. */
export function buildHeaderRecord(input: { blob: BlobRef; alt: string; labels: unknown; textColor: string | null }) {
  return {
    image: input.blob,
    alt: input.alt,
    ...(input.labels ? { labels: input.labels } : {}),
    ...(input.textColor ? { textColor: input.textColor } : {}),
  }
}
