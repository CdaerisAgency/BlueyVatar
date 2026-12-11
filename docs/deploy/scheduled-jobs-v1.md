# Scheduled jobs (v1)

The indexer runs the daily database cleanup jobs. Delivery no longer runs them, so a delivery machine that scales to zero does not wake for cleanup.

## Jobs

| Job | Runs | Work |
| --- | --- | --- |
| `log_retention` | daily | Clears report IP hashes and daily profile view counts older than `LOG_RETENTION_DAYS`. Then, while the live log size is above `LOG_RETENTION_MAX_GB`, it clears the oldest rows. Details in [Log retention](log-retention-v2.md). |
| `rate_window_cleanup` | daily | Deletes expired rows from `rate_windows`. Expired rows reset on next use, so this only reclaims space. |

Other indexer jobs keep their own schedules.

## When a job runs

- At indexer start, each job checks once right away, then checks hourly.
- A job runs when its last successful run started 24 hours or more ago.
- The start time of the last successful run is stored in `job_runs` (migration `0048_job_runs.sql`). A restart does not reset the schedule.
- A failed run is not recorded, so the next hourly check retries it. Failures are logged and sent to the error tracker, tagged with the job name.
- `log_retention` logs a line only when it deletes or clears rows. `rate_window_cleanup` logs nothing on success.

## Settings

- `LOG_RETENTION_DAYS`: default 90. Values above 90 are clamped to 90.
- `LOG_RETENTION_MAX_GB`: default 5, per log store.

Invalid values fall back to the defaults.

The indexer reads both variables. If they are set on delivery, set the same values on the indexer app (Fly secrets or `fly/indexer.toml` `[env]`); otherwise the indexer uses the defaults. `apps/indexer/.env.example` lists them.

## Billing rows

Log retention does not touch `stripe_events` or other billing rows. Billing retention in `apps/indexer/src/billing-retention.ts` is the only job that purges them.
