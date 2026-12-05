### Added
- Delivery: an opt-in load-test fixture resolver (`LOADTEST_FIXTURE_RESOLVER=1`) that serves the synthetic load-test accounts from the database, so a staging load test sends nothing to plc.directory. The app refuses to start with it outside a staging app.
