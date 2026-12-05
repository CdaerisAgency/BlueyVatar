# Warming the next scheduled avatar (v2)

Part of issue #218 ("Flip burst"). When a scheduled change makes another image the default (an avatar calendar entry starts or ends, or out-of-office ends), the indexer warms that image's signed `/img` URLs a few minutes before the change, so the first viewers after the flip do not each pay a resize. v2: holiday days are warmed too, now that the holiday data is in `packages/core`. It uses the same warmer, sizes, formats, and caps as [CDN cache warming](cdn-warming-v1.md).

## How much it adds

The flip itself writes the new default image record, and the indexer already warms an image when it sees that write (see [CDN cache warming](cdn-warming-v1.md)). Delivery starts serving the new image at that same moment, so without this job the first viewers race that warm. This job only closes that gap by warming earlier. Whether that matters enough to keep is unmeasured: compare the `cache warm` lines of this job (a `miss` means it did useful work, a `hit` means the image was still cached) over a week.

## What it warms

- **Avatar calendar** (`avatar_schedule.next_change_at`): the image the calendar tick will make the default, worked out with the same rules as `tickSchedule` and `holidayHook` in `apps/web/lib/schedule/flow.ts` (date entry, then a picked holiday, then weekly entry, or the previous default when no entry applies). Holiday dates come from `@blueyvatar/core/holiday-data`, the same module the web app reads (see [Holiday avatars](../holidays-v3.md)). One difference from the tick: the tick applies entries only for Plus accounts and this job does not check the plan, so an account that left Plus can get one warm it does not need.
- **Out-of-office ending** (`avatar_effects`, state `active`, `away_end_at`): the previous default that comes back.

## What it skips

- Flips onto an image that does not exist yet. Out-of-office switch-on and a calendar flip while a frame or filter look is in force both render a new image at flip time, so there is nothing to warm in advance. That image is warmed when the indexer sees the new record, as for any upload.
- Accounts with an inactive repository, a hidden profile, an active moderation label, or an app push turned on (the push purges and re-warms the account's images anyway), and images that are blocked.

## Memory

The indexer now loads the holiday data set (the pinned `date-holidays` library) when it starts. Measured locally: about 0.35 seconds and about 33 MB more resident memory, paid at startup even when `WARM_NEXT_LOOK` is `off`. The first lookup for a country and year takes about 10 to 40 ms and is cached. Check the indexer's memory on Fly after the deploy.

## Timing

The job runs every minute and looks at flips in the next `WARM_NEXT_LOOK_WINDOW_SECONDS`. Each account warms at `flip - lead + jitter`. The jitter is 0 to 300 seconds, fixed per DID (a SHA-256 of the DID), so accounts that flip at the same local midnight do not all warm in the same second. The lead is held at 360 seconds or more, so the warm always lands at least one job interval before the flip. Each (DID, flip, image) is warmed once per indexer process. A restart can warm one flip a second time, which costs a few cache hits.

## Settings (indexer)

| Variable | Default | Meaning |
| --- | --- | --- |
| `WARM_NEXT_LOOK` | on | `off` turns the job off. It is also off when cache warming is off (`PUBLIC_DELIVERY_URL` or `IMG_SIGNING_SECRET` unset). |
| `WARM_NEXT_LOOK_WINDOW_SECONDS` | 600 | How far ahead each run looks. Raised to the lead when smaller. |
| `WARM_NEXT_LOOK_LEAD_SECONDS` | 420 | How long before the flip the warm starts, before jitter. At least 360. |
| `WARM_NEXT_LOOK_BATCH` | 50 | Rows per database page. Each run pages through the whole window, at most 20 pages (1,000 accounts at the default) for each kind of flip. |

Concurrency, the per-minute cap, the timeout, and the sizes and formats are the shared `WARM_CONCURRENCY`, `WARM_MAX_PER_MINUTE`, `WARM_SIZES`, and `WARM_FORMATS` from [CDN cache warming](cdn-warming-v1.md). Requests over the per-minute cap are dropped, never retried.

## Logs

A run that warmed or failed anything logs `next look warm {"upcoming":N,"due":N,"warmed":N,"skipped":N,"failed":N}`, and each warm logs the usual `cache warm` line with its `cf-cache-status` counts. A failure for one account logs `next look warm failed` and the job goes on.
