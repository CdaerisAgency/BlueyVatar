### Fixed

- Account lockout checks now fail closed when the store errors.
- Schedule edits no longer overwrite each other when made at the same time.
- Scheduled avatar changes and holiday settings save again on an existing schedule; they failed on a database check when the time zone was not part of the change.

### Changed

- In production the web app stops at startup without DATABASE_URL, and /api/health returns 503 when it is unset. Local development needs a database.
- The web app warns at startup when client IP headers or content screening are not configured.
- Unexpected errors in push, Stripe, effects, and schedule handlers are logged.
