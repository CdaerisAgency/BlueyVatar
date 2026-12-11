import type { Hono } from 'hono'
import { entitlementsFor } from '@blueyvatar/core'
import type { Ctx } from '../context.js'
import { fail, type AppEnv } from '../http.js'
import { IMG_FILE, respondDefaultImage, respondResized } from './default.js'

export function mountOverLimit(app: Hono<AppEnv>, ctx: Ctx): void {
  const { deps } = ctx

  // Target of the over-limit redirect. Unsigned and public like /default: the owner's uploaded
  // avatar (or the silhouette when none is set) carries no user data.
  app.get('/default/over-limit/:file', async (c) => {
    const m = IMG_FILE.exec(c.req.param('file'))
    if (!m) return fail(c, 400, 'invalid_format', 'Expected {size}.{png|jpeg|webp}')
    const size = Math.min(Math.max(Number(m[1]), 1), entitlementsFor('free', deps.settings.current()).maxSize)
    const format = m[3] as 'png' | 'jpeg' | 'webp'
    const asset = await deps.overLimitAsset.get()
    if (!asset) return respondDefaultImage(c, deps, 'mp', 'over-limit', '', size, format)
    return respondResized(c, deps, asset.bytes, size, format)
  })
}
