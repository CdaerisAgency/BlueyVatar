// New page copy goes in its area file in this directory (public.ts or account.ts), not here.
/**
 * All marketing copy lives in this directory so it can be swapped in one edit.
 * Prices are not here. They come from ./pricing.ts.
 */
import { ACCOUNT_COPY } from './account'
import { PUBLIC_COPY } from './public'

export const COPY = { ...PUBLIC_COPY, ...ACCOUNT_COPY } as const
