import { trimSlash } from './trim-slash'

const LOCAL_DELIVERY = 'http://localhost:3001'

/** Delivery origin the web app calls on the server (DELIVERY_URL). Trailing slashes are dropped so paths join cleanly. */
export function deliveryBase(env: Record<string, string | undefined> = process.env): string {
  return trimSlash(env.DELIVERY_URL || LOCAL_DELIVERY)
}

/**
 * Delivery origin a browser loads images and links from. The web host has no `/avatar/{hash}` or `/go/{handle}/{platform}`
 * route, so URLs built on PUBLIC_URL answer "Page not found" (issue #223 items 7 and 8). Falls back to DELIVERY_URL.
 */
export function publicDeliveryBase(env: Record<string, string | undefined> = process.env): string {
  return trimSlash(env.PUBLIC_DELIVERY_URL || env.DELIVERY_URL || LOCAL_DELIVERY)
}
