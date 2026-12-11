### Fixed

- Account lockout checks now fail closed when the store errors.
- Schedule edits no longer overwrite each other when made at the same time.

### Changed

- The web app refuses to start without DATABASE_URL outside tests.
- The web app warns at startup when client IP headers or content screening are not configured.
- Unexpected errors in push, Stripe, effects, and schedule handlers are logged.
