# OAuth request lock

Refresh tokens are single use, so two machines refreshing one account at once can revoke the stored session. The OAuth client takes a lock around every session read (restore and each authenticated request to the person's home server) and around token refresh, so web passes it a request lock (`apps/web/lib/oauth-lock.ts`).

With `DATABASE_URL` set the lock is a Postgres transaction level advisory lock (`pg_advisory_xact_lock`) named `oauth-lock:@atproto-oauth-client-<did>`, shared by every Fly machine (look for it in `pg_locks` while a request holds it). The lock is taken inside a transaction that stays open on one connection for the whole protected call and ends with `COMMIT`, which frees it. This works through Neon's pooled `-pooler` endpoint (PgBouncer in transaction mode), because the pooler keeps one backend for the whole transaction. A session level advisory lock does not work there: the lock and the unlock can run on different backends and leave the lock held (issue #420). No separate direct connection string is needed for the lock.

The lock uses its own small pool (`OAUTH_LOCK_POOL_MAX`, default 10, 10 second connect timeout), separate from `PG_POOL_MAX`, so a lock holder never takes a connection the session store needs. A waiter gives up after 5 seconds (`LOCK_WAIT_MS`) on the lock itself, so the longest single wait is about 15 seconds when the lock pool is also full (10 s connect plus 5 s lock). A holder normally keeps the lock for well under a second. While it holds the lock the transaction is idle, for at most the client's 30 second refresh timeout, so neither Postgres (`idle_in_transaction_session_timeout`) nor the pooler may end an idle transaction sooner than that. The request never runs without the lock, because an unlocked refresh with an already used token makes the client delete the stored session. When the lock cannot be had, the person sees "Your account is busy right now. Try again in a moment." (no sign-in link, the session is still valid) and the log shows `oauth lock unavailable`. Within one page request the session is not restored again for that account after a lock failure, so the wait happens at most once per render. A steady stream of those lines means the lock pool is too small or a home server is slow.

### Log lines

None of these lines carry the lock key, because it holds the DID. `oauth lock unavailable` carries the DID, as before.

- `oauth lock slow` with `phase: 'wait'`, `connectMs` and `lockMs`: the lock was had, but the connect or the wait took 1 second or more (`LOCK_SLOW_MS`).
- `oauth lock slow` with `phase: 'hold'` and `heldMs`: a holder kept the lock 1 second or more, usually a slow token refresh.
- `oauth lock wait failed` with `reason` (`connect` or `lock`), the milliseconds waited and the Postgres `code` (`55P03` is a lock timeout): the waiter gave up and the request showed the busy message.
- `oauth lock unavailable` with the DID, and `during: 'request'` when it happened in a call to the home server instead of the session restore.

### Locks left by the session level build

Session and transaction level advisory locks share one key space, and the key is unchanged, so old and new machines exclude each other during a rollout. A session level lock that the earlier build left on a pooled backend still blocks the new code (5 seconds at a time) until that backend closes. Before or right after deploying this change, run this on the direct URL (`DATABASE_URL_DIRECT`):

```sql
SELECT l.pid, l.granted, a.state, a.state_change FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE l.locktype = 'advisory';
```

A granted advisory lock on an `idle` backend (not `idle in transaction`) is a leftover. End it with `SELECT pg_terminate_backend(<pid>)` or restart the Neon compute. Under the new code, a granted advisory lock only shows on a backend that is `idle in transaction` or `active`, and only while a request runs.

Without `DATABASE_URL` the lock works inside one process. Only tests run that way: the web app needs a database in production and in local development.
