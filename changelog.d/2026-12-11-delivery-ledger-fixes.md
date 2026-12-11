### Changed

- `/img` returns 400 (was 404) for an invalid `size` or `quality`.
- `/qr` accepts only `s`, `size`, and `ttl`; avatar-only options no longer cause a 400.
- Delivery refuses to start without `DATABASE_URL`, and in production without `ORIGIN_SECRET` when Cloudflare is trusted.

### Fixed

- `/profile` returns 404 for accounts labeled `!no-unauthenticated`, and when the Bluesky profile cannot be read. `/img` applies the same rule.
- Header-mode publishable keys enforce the publishable-domain list.
- Repeated invalid API keys from one client are rate limited with 429 `rate_limited`. IPv6 clients are limited per /64.
- `/default` returns 400 for size 0 and for seeds longer than 200 characters. Anonymous over-limit requests redirect instead of failing.
- `/profile` and `/qr` send `no-store` when a read they depend on fails.
- A metering write failure is logged and no longer fails the request.
