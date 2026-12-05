import type { Context, Hono } from 'hono'
import { DEFAULT_STYLES, ROBOHASH_SETS, type DefaultStyle, type RobohashSet } from '@blueyvatar/core'
import type { Ctx } from '../context.js'
import { fail, overloaded } from '../http.js'
import { cleanInitials, defaultSvg } from '../defaults.js'
import { ResizeBusyError } from '../resize.js'

const IMG_FILE = /^(\d{1,4})(?:-q(\d{1,3}))?\.(png|jpeg|webp)$/

export const DEFAULT_IMG_FILE = IMG_FILE

/** Renders a default style to an image response. Shared by /default/:style/:file and /default/over-limit/:file. */
export async function respondDefaultImage(c: Context, deps: Ctx['deps'], style: DefaultStyle, seed: string, initials: string, size: number, format: 'png' | 'jpeg' | 'webp', robohashSet: RobohashSet = 'set1') {
  const svg = defaultSvg(style, seed, initials, robohashSet)
  let bytes: Uint8Array
  try {
    bytes = await deps.resize({ input: new TextEncoder().encode(svg), size, format, quality: 85 })
  } catch (err) {
    if (err instanceof ResizeBusyError) return overloaded(c, err)
    throw err
  }
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
    'content-type': `image/${format}`,
    'cache-control': 'public, max-age=86400',
  })
}

export function mountDefault(app: Hono, ctx: Ctx): void {
  const { deps } = ctx

  // Defaults stay unsigned: they carry no user content, no visibility rule applies to them, and
  // the output is a pure function of the public style, seed, and initials, so there is nothing
  // for a signature to protect. The 24h public cache bounds the resize cost.
  app.get('/default/:style/:file', async (c) => {
    const style = c.req.param('style')
    const m = IMG_FILE.exec(c.req.param('file'))
    if (!m || !(DEFAULT_STYLES as readonly string[]).includes(style) || style === '404') {
      return fail(c, 404, 'not_found', 'Unknown default')
    }
    const size = Math.min(Number(m[1]), 2048)
    // The set is part of the URL, so each set caches separately. Anything but set2 or set3 draws set1.
    const set = c.req.query('set') ?? ''
    const robohashSet = style === 'robohash' && (ROBOHASH_SETS as readonly string[]).includes(set) ? (set as RobohashSet) : 'set1'
    return respondDefaultImage(c, deps, style as DefaultStyle, c.req.query('seed') ?? '', cleanInitials(c.req.query('initials')), size, m[3] as 'png' | 'jpeg' | 'webp', robohashSet)
  })
}
