import { CARD_STATUS, cardHeaders, embedderOrigin, loadCardProfile, renderCardFor } from '../../../../lib/profile-card'
import { siteUrl } from '../../../../lib/site'
import { deliveryBase, publicDeliveryBase } from '../../../../lib/delivery-base'

/** Embeddable profile card, also reachable as /p/{handle}.card (see next.config.ts). Lives in web beside /p/{handle}, which reads the same delivery profile JSON. */
export async function GET(req: Request, { params }: { params: Promise<{ handle: string }> }): Promise<Response> {
  const { handle } = await params
  const site = siteUrl()
  const deliveryUrl = deliveryBase()
  // The browser loads the avatar, so it needs the public delivery origin.
  const publicDelivery = publicDeliveryBase()
  const token = new URL(req.url).searchParams.get('token')
  const embedder = embedderOrigin(req.headers, [new URL(site).host, req.headers.get('x-forwarded-host') ?? req.headers.get('host')])
  const load = await loadCardProfile(handle, { deliveryUrl, token, ...(embedder ? { embedder } : {}) })
  const profileHandle = load.kind === 'ok' ? load.profile.handle ?? handle : handle
  const html = renderCardFor(load, { deliveryBase: publicDelivery, profileUrl: `${site}/p/${encodeURIComponent(profileHandle)}` })
  return new Response(html, { status: load.kind === 'ok' ? 200 : CARD_STATUS[load.kind], headers: cardHeaders(publicDelivery) })
}
