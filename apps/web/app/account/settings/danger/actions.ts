'use server'

import { redirect } from 'next/navigation'
import { makeBack } from '../../../../lib/action-run'
import { clearSessionCookie, oauthClient, signedInDid } from '../../../../lib/auth'
import { confirmationMatches, deleteAccountData, DeletionBlocked } from '../../../../lib/account-data'
import { attestationWriter } from '@blueyvatar/core/verification'
import { stripeClient } from '../../../../lib/billing/stripe'
import { purgeImagePrefixes } from '../../../../lib/cache-purge'
import { cfSaasConfig, deleteHostname } from '../../../../lib/cf-saas'
import { limited } from '../../../../lib/rate-guard'
import { getPool } from '../../../../lib/pool'

const back = makeBack<'error'>('/account/settings/danger')

/** Deletes everything except billing records, signs the person out, and shows what was kept. */
export async function deleteMyData(form: FormData): Promise<void> {
  const did = await signedInDid()
  const wait = await limited(['deleteData.did', 'deleteData.ip'], did)
  if (wait) return back('error', wait)
  if (!confirmationMatches(String(form.get('confirm') ?? ''))) return back('error', 'Type the confirmation phrase exactly to delete your data.')
  const pool = getPool()
  if (!pool) return back('error', 'Deleting data needs the database, which is not configured here.')
  const stripe = stripeClient()
  const cf = cfSaasConfig()
  try {
    await deleteAccountData(pool, did, {
      cancelSubscription: stripe ? async (id) => void (await stripe.subscriptions.cancel(id)) : undefined,
      deleteHostname: cf ? (id) => deleteHostname(cf, id) : undefined,
      removeAttestation: (uri) => attestationWriter().remove(uri),
      purgeImages: async (d, cids) => void (await purgeImagePrefixes(d, cids)),
    })
  } catch (err) {
    if (err instanceof DeletionBlocked) return back('error', err.message)
    console.error('account deletion failed', err instanceof Error ? err.message : 'unknown')
    return back('error', 'Something went wrong and your data was not deleted. Try again.')
  }
  // Data is already deleted: the revoke is best effort and must not block the redirect.
  await (await oauthClient()).revoke(did).catch(() => undefined)
  await clearSessionCookie()
  return redirect('/data-deleted')
}
