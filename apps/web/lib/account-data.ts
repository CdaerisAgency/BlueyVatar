import type pg from 'pg'
import { maskDomain, maskEmail } from './mask'
import { decryptJson } from '@blueyvatar/core/verification'
import { releaseAllPg } from './email-links-pg'
import { DELETE_STEPS, EXPORT_SOURCES, type SourceKey } from './account-data/sources'

/** Stripe billing rows are kept this long after a user deletes their data (owner decision on issue #140). */
export const BILLING_RETENTION_YEARS = 7

/** The phrase a person types to confirm deletion. */
export const DELETE_CONFIRMATION = 'delete my data'

export const confirmationMatches = (typed: string): boolean => typed.trim().toLowerCase() === DELETE_CONFIRMATION

type Q = Pick<pg.Pool, 'query'>
const iso = (d: unknown): string | null => (d instanceof Date ? d.toISOString() : d == null ? null : String(d))

/**
 * Everything blueyvatar holds about one DID, as plain JSON. Never includes key hashes or secrets, the stored
 * primary email beyond a masked form, reports filed against the DID, or an admin's internal decision note on an appeal. Billing rows are included as a summary.
 * Beyond the fields most people expect, the file also holds email holds, organization memberships and their audit history, the Stripe
 * customer ID, bug report screenshots (kept 90 days, admins only), free effect offers you were listed for, emailed about, or dismissed, avatar effect settings (frame choice, out-of-office dates and time zone, and the default to restore), the avatar calendar (dates, weekly choices, holiday country and picks, and time zone), and the avatar sync change log (own rows only, no DID or row ids), and the indexed copy of avatars and profile (the data page text should list them; issue #223).
 */
export async function exportAccountData(pool: Q, did: string, now: Date = new Date(), decrypt: (enc: string) => string = (e) => decryptJson<string>(e)) {
  const q = async (sql: string, params: unknown[] = [did]) => (await pool.query(sql, params)).rows as Record<string, unknown>[]
  const results = await Promise.all(EXPORT_SOURCES.map((e) => q(e.sql)))
  const r = Object.fromEntries(EXPORT_SOURCES.map((e, i) => [e.key, results[i]!]))
  const { links, holds, notice, profileLinks, claims, attestations, rules, licenses, keys, domains, customers, subs, images, profile, views, orgs, orgAudit, appeals, avatarSync, avatarLog, bugShots, effects, offers, calendar, uploadScans } = r as Record<SourceKey, Record<string, unknown>[]>
  let primaryEmail: string | null = null
  if (notice[0]) {
    try {
      primaryEmail = maskEmail(decrypt(String(notice[0].email_enc)))
    } catch (err) {
      console.error('account export: primary email decrypt failed', err instanceof Error ? err.message : 'unknown')
      primaryEmail = null
    }
  }
  // The primary link's domain is masked like primaryMasked, because the account page promises the primary address only in masked form.
  // Each link also reports whether its address is stored (encrypted, migration 0037) and the masked form. The encrypted value itself never leaves.
  const maskedLinks = links.map(({ email_enc, ...r }) => {
    let addressMasked: string | null = null
    if (typeof email_enc === 'string') {
      try {
        addressMasked = maskEmail(decrypt(email_enc))
      } catch (err) {
        console.error('account export: address decrypt failed', err instanceof Error ? err.message : 'unknown')
        addressMasked = null
      }
    }
    const base = { ...r, address_stored: typeof email_enc === 'string', address_masked: addressMasked }
    return r.is_primary === true && typeof r.email_domain === 'string' ? { ...base, email_domain: maskDomain(r.email_domain) } : base
  })
  const dates = <T extends Record<string, unknown>>(rows: T[]) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? iso(v) : v])))
  return {
    exportedAt: now.toISOString(),
    did,
    note: "Records in your own atproto repository (avatars, profile, claims, links, gallery) are stored by your Bluesky account's home server and are not part of this file.",
    emails: { primaryMasked: primaryEmail, links: dates(maskedLinks), holds: dates(holds) },
    profileLinks: dates(profileLinks),
    claims: dates(claims),
    attestations: dates(attestations),
    visibilityRules: dates(rules)[0] ?? null,
    licenses: dates(licenses),
    apiKeys: dates(keys),
    customDomain: dates(domains)[0] ?? null,
    organizations: { memberships: dates(orgs), audit: dates(orgAudit) },
    appeals: dates(appeals),
    effects: dates(effects)[0] ?? null,
    effectOffers: dates(offers),
    avatarCalendar: dates(calendar)[0] ?? null,
    bugReportScreenshots: dates(bugShots).map(({ image_base64, ...r }) => ({ ...r, mimeType: 'image/jpeg', imageBase64: image_base64 })),
    avatarSync: { settings: dates(avatarSync)[0] ?? null, log: dates(avatarLog) },
    billing: { customers: dates(customers), subscriptions: dates(subs) },
    profileViews: views.map((r) => ({ day: r.day, views: Number(r.views), jsonCalls: Number(r.json_calls) })),
    indexed: { images: dates(images), profile: profile[0]?.record ?? null },
    uploadScans: dates(uploadScans),
  }
}

export type DeleteDeps = {
  /** Cancels a Stripe subscription at once. A throw stops the deletion before anything is removed. */
  cancelSubscription?: (stripeSubscriptionId: string) => Promise<void>
  /** Removes the Cloudflare for SaaS hostname. A throw stops the deletion. */
  deleteHostname?: (cfId: string) => Promise<void>
  /** Removes an attestation record from the service repo. Best effort, after the database commit. */
  removeAttestation?: (uri: string) => Promise<void>
  /** Purges cached image URLs for the DID. Best effort, after the database commit. */
  purgeImages?: (did: string, cids: string[]) => Promise<void>
}

export class DeletionBlocked extends Error {}

/** Shown when the billing owner of an organization that still has other members deletes their account (issue #180). */
export const ORG_BILLING_BLOCK =
  'You are the billing owner of an organization that still has other members. Nothing was deleted. Remove the other members from the organization first; the organization and its subscription then go away with your account.'

export type DeleteSummary = { emailLinksHeld: number; images: number; claims: number; subscriptionsCanceled: number }

/**
 * Deletes everything blueyvatar holds for the DID except Stripe billing rows, which are marked `deleted_at` so the
 * retention job can remove them 7 years later. Email links become 30-day holds through the same statements the indexer
 * runs when Tap reports an account as deleted. `oauth_state` has no DID column (the value is encrypted and expires
 * within an hour), so it is not touched here.
 */
export async function deleteAccountData(pool: pg.Pool, did: string, deps: DeleteDeps = {}): Promise<DeleteSummary> {
  const rows = async (sql: string) => (await pool.query(sql, [did])).rows as Record<string, string>[]

  // The billing owner holds the organization's Stripe customer, so they cannot leave it behind with other members in it.
  const stuck = await rows(
    `SELECT l.org_id FROM licenses l WHERE l.owner = $1 AND l.org_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM organization_members m WHERE m.org_id = l.org_id AND m.did <> $1)`,
  )
  if (stuck.length > 0) throw new DeletionBlocked(ORG_BILLING_BLOCK)
  // External systems first, so a Stripe or Cloudflare failure stops the deletion before any local row is removed.
  // If the database step fails after they succeed, those calls are not undone.
  const live = await rows("SELECT stripe_subscription_id AS id FROM subscriptions WHERE did = $1 AND status NOT IN ('canceled', 'incomplete_expired')")
  if (live.length > 0 && !deps.cancelSubscription) throw new DeletionBlocked('Deleting data needs Stripe to cancel your subscription, and Stripe is not set up here. Nothing was deleted.')
  try {
    for (const s of live) await deps.cancelSubscription!(s.id!)
  } catch {
    throw new DeletionBlocked('Could not cancel your subscription with Stripe. Nothing was deleted. Try again, or cancel it from Manage billing first.')
  }
  const domain = (await rows('SELECT cf_id FROM custom_domains WHERE did = $1'))[0]
  if (domain && !deps.deleteHostname) throw new DeletionBlocked('Deleting data needs Cloudflare to remove your custom domain, and Cloudflare is not set up here. Nothing was deleted.')
  try {
    if (domain) await deps.deleteHostname!(domain.cf_id!)
  } catch {
    throw new DeletionBlocked('Could not remove your custom domain from Cloudflare. Nothing else was deleted. Try again later.')
  }
  const cids = (await rows('SELECT DISTINCT cid FROM images WHERE did = $1')).map((r) => r.cid!)
  const uris = (await rows("SELECT uri FROM attestations WHERE claim_did = $1 AND result <> 'revoked'")).map((r) => r.uri!)

  const c = await pool.connect()
  let summary: DeleteSummary
  try {
    await c.query('BEGIN')
    const emailLinksHeld = await releaseAllPg(c, did)
    const removed: Record<string, number> = {}
    for (const { table, column } of DELETE_STEPS) removed[table] = (await c.query(`DELETE FROM ${table} WHERE ${column} = $1`, [did])).rowCount ?? 0
    await c.query('UPDATE reports SET reporter_did = NULL, reporter_contact = NULL WHERE reporter_did = $1', [did])
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`license:${did}`])
    await leaveOrganizations(c, did)
    // Cascades to api_keys, usage_counters, and usage_alerts. Billing rows no longer depend on the license (migration 0022).
    await c.query('DELETE FROM licenses WHERE owner = $1', [did])
    await c.query('UPDATE billing_customers SET deleted_at = coalesce(deleted_at, now()) WHERE did = $1', [did])
    await c.query("UPDATE subscriptions SET deleted_at = coalesce(deleted_at, now()), status = CASE WHEN status = 'incomplete' THEN 'incomplete_expired' ELSE 'canceled' END WHERE did = $1", [did])
    await c.query('COMMIT')
    summary = { emailLinksHeld, images: removed.images ?? 0, claims: removed.claims ?? 0, subscriptionsCanceled: live.length }
  } catch (err) {
    // A failed rollback is secondary: the original error is rethrown below.
    await c.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    c.release()
  }

  for (const uri of uris) await deps.removeAttestation?.(uri).catch((e) => console.error('attestation remove failed', e instanceof Error ? e.message : 'unknown'))
  if (cids.length) await deps.purgeImages?.(did, cids).catch((e) => console.error('image purge failed', e instanceof Error ? e.message : 'unknown'))
  return summary
}

/**
 * Organization rows of a deleting account (issue #166, #180). An organization the DID is the billing owner of, and has no other
 * members, is deleted with its license, keys, usage, and audit rows; its billing rows are marked deleted by the caller. In any other
 * organization the DID just leaves: membership goes, and the DID is cleared from audit rows and `added_by` so the organization keeps
 * its history without the deleted identity. A billing owner who still has co-members is refused before anything is removed.
 */
async function leaveOrganizations(c: pg.PoolClient, did: string): Promise<void> {
  const orgs = (await c.query('SELECT org_id FROM organization_members WHERE did = $1 ORDER BY org_id', [did])).rows as { org_id: string }[]
  for (const { org_id: orgId } of orgs) {
    // Same lock the membership changes take, so a member added at this instant cannot slip in after the check.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`org:${orgId}`])
    const billing = (await c.query('SELECT 1 FROM licenses WHERE org_id = $1 AND owner = $2', [orgId, did])).rowCount ?? 0
    const others = (await c.query('SELECT count(*)::int AS n FROM organization_members WHERE org_id = $1 AND did <> $2', [orgId, did])).rows[0].n as number
    if (billing > 0) {
      if (others > 0) throw new DeletionBlocked(ORG_BILLING_BLOCK)
      // Cascades to members, audit, the organization license, its keys, usage counters, and usage alerts.
      await c.query('DELETE FROM organizations WHERE org_id = $1', [orgId])
      continue
    }
    await c.query('DELETE FROM organization_members WHERE org_id = $1 AND did = $2', [orgId, did])
    await c.query("INSERT INTO organization_audit (org_id, actor, action, target_did, detail) VALUES ($1, NULL, 'member_left', NULL, 'account deleted')", [orgId])
  }
  await c.query('UPDATE organization_audit SET actor = NULL WHERE actor = $1', [did])
  await c.query('UPDATE organization_audit SET target_did = NULL WHERE target_did = $1', [did])
  await c.query('UPDATE organization_members SET added_by = NULL WHERE added_by = $1', [did])
}
