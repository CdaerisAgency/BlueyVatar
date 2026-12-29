import type pg from 'pg'

/**
 * Read-only queries for the account detail page. Never selects email, email_enc, key_hash, key prefixes,
 * token or secret columns, reporter contact, IP hashes, Stripe customer or subscription IDs, or Cloudflare IDs.
 */

type Q = Pick<pg.Pool, 'query'>

export interface RepoRow { handle: string | null; active: boolean; status: string | null; updated_at: Date }
export interface LicenseRow { tier: string; status: string; grace_ends_at: Date | null }
export interface SubscriptionRow { tier: string; status: string; current_period_end: Date | null; cancel_at_period_end: boolean; past_due_since: Date | null }
export interface ContentRow { images: number; blocked: number; claims: number; verified: number; failed: number; revoked: number }
export interface SessionRow { count: number; last_used_at: Date | null; device: string | null }
export interface PrefsRow { usage_alerts: boolean; billing_notices: boolean; offer_notices: boolean }
export interface VisibilityRow { keyed_only: boolean; domain_allowlist: string[]; hidden_profile: boolean; email_lookup_opt_out: boolean }
export interface DomainRow { hostname: string; status: string; verified_at: Date | null }
export interface KeyStateRow { kind: 'secret' | 'publishable'; state: 'active' | 'expired' | 'revoked'; n: number }
export interface OrgRow { name: string; role: string }
export interface ActionCountRow { action: string; n: number; last_at: Date }
export interface ReportCountRow { open: number; total: number }

export interface KeyCounts { active: number; expired: number; revoked: number }
export type KeySummary = Record<'secret' | 'publishable', KeyCounts>

export interface AccountDetail {
  did: string
  repo: RepoRow | null
  license: LicenseRow | null
  subscriptions: SubscriptionRow[]
  content: ContentRow
  sessions: SessionRow
  prefs: PrefsRow | null
  visibility: VisibilityRow | null
  domain: DomainRow | null
  keys: KeySummary
  orgs: OrgRow[]
  actions: ActionCountRow[]
  reports: ReportCountRow
  suspendedSince: Date | null
}

/** Counts per key kind and state. Revoked wins over expired, matching how the account pages label keys. */
export function summarizeKeys(rows: KeyStateRow[]): KeySummary {
  const out: KeySummary = {
    secret: { active: 0, expired: 0, revoked: 0 },
    publishable: { active: 0, expired: 0, revoked: 0 },
  }
  for (const r of rows) out[r.kind][r.state] += r.n
  return out
}

/** Aggregate queries (count, max, array_agg without GROUP BY) always return exactly one row. */
function one<T>(rows: T[]): T {
  const row = rows[0]
  if (!row) throw new Error('aggregate query returned no row')
  return row
}

export async function loadAccountDetail(pool: Q, did: string): Promise<AccountDetail> {
  const [repo, license, subscriptions, content, sessions, prefs, visibility, domain, keyRows, orgs, actions, reports, suspension] = await Promise.all([
    pool.query<RepoRow>('SELECT handle, active, status, updated_at FROM repos WHERE did = $1', [did]),
    pool.query<LicenseRow>(
      'SELECT tier, status, grace_ends_at FROM licenses WHERE owner = $1 AND org_id IS NULL ORDER BY created_at DESC LIMIT 1',
      [did],
    ),
    pool.query<SubscriptionRow>(
      `SELECT tier, status, current_period_end, cancel_at_period_end, past_due_since
         FROM subscriptions WHERE did = $1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 10`,
      [did],
    ),
    pool.query<ContentRow>(
      `SELECT (SELECT count(*)::int FROM images WHERE did = $1) AS images,
              (SELECT count(*)::int FROM blocked_images WHERE did = $1 AND unblocked_at IS NULL) AS blocked,
              (SELECT count(*)::int FROM claims WHERE did = $1) AS claims,
              (SELECT count(*)::int FROM attestations WHERE claim_did = $1 AND result = 'verified') AS verified,
              (SELECT count(*)::int FROM attestations WHERE claim_did = $1 AND result = 'failed') AS failed,
              (SELECT count(*)::int FROM attestations WHERE claim_did = $1 AND result = 'revoked') AS revoked`,
      [did],
    ),
    pool.query<SessionRow>(
      `SELECT count(*)::int AS count, max(last_used_at) AS last_used_at,
              (array_agg(device ORDER BY last_used_at DESC))[1] AS device
         FROM web_session WHERE did = $1`,
      [did],
    ),
    pool.query<PrefsRow>('SELECT usage_alerts, billing_notices, offer_notices FROM notification_prefs WHERE did = $1', [did]),
    pool.query<VisibilityRow>(
      'SELECT keyed_only, domain_allowlist, hidden_profile, email_lookup_opt_out FROM visibility_rules WHERE did = $1',
      [did],
    ),
    pool.query<DomainRow>('SELECT hostname, status, verified_at FROM custom_domains WHERE did = $1', [did]),
    pool.query<KeyStateRow>(
      `SELECT kind, state, count(*)::int AS n FROM (
         SELECT k.kind,
                CASE WHEN k.revoked_at IS NOT NULL THEN 'revoked'
                     WHEN k.expires_at IS NOT NULL AND k.expires_at <= now() THEN 'expired'
                     ELSE 'active' END AS state
           FROM api_keys k JOIN licenses l ON l.license_id = k.license_id
          WHERE l.owner = $1
       ) x GROUP BY kind, state`,
      [did],
    ),
    pool.query<OrgRow>(
      `SELECT o.name, m.role FROM organization_members m JOIN organizations o ON o.org_id = m.org_id
        WHERE m.did = $1 ORDER BY o.name LIMIT 50`,
      [did],
    ),
    pool.query<ActionCountRow>(
      `SELECT action, count(*)::int AS n, max(created_at) AS last_at
         FROM admin_actions WHERE target_did = $1 GROUP BY action ORDER BY n DESC, action LIMIT 50`,
      [did],
    ),
    pool.query<ReportCountRow>(
      `SELECT count(*) FILTER (WHERE status = 'open')::int AS open, count(*)::int AS total
         FROM reports WHERE target_did = $1`,
      [did],
    ),
    pool.query<{ suspended_at: Date }>('SELECT suspended_at FROM account_suspensions WHERE did = $1 AND lifted_at IS NULL', [did]),
  ])
  return {
    did,
    repo: repo.rows[0] ?? null,
    license: license.rows[0] ?? null,
    subscriptions: subscriptions.rows,
    content: one(content.rows),
    sessions: one(sessions.rows),
    prefs: prefs.rows[0] ?? null,
    visibility: visibility.rows[0] ?? null,
    domain: domain.rows[0] ?? null,
    keys: summarizeKeys(keyRows.rows),
    orgs: orgs.rows,
    actions: actions.rows,
    reports: one(reports.rows),
    suspendedSince: suspension.rows[0]?.suspended_at ?? null,
  }
}
