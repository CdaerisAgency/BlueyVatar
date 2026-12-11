-- Index fixes: one duplicate index removed, and indexes for the billing and verified-account search lookups.
-- The runner supplies the transaction and records this file, so it runs once. See CONTRIBUTING.md (Migrations).

-- stripe_events_processed_idx (0022) duplicates stripe_events_age_idx (0020): both are btree indexes on processed_at.
DROP INDEX stripe_events_processed_idx;

-- Delivery's entitlement lookup, web billing, and the admin views filter subscriptions by did and status.
CREATE INDEX subscriptions_did_idx ON subscriptions (did, status);

-- Verified-account search matches claims on platform and uri, exactly or case-folded.
-- See docs/research/verified-account-search-v1.md.
CREATE INDEX claims_platform_lower_uri_idx ON claims (platform, lower(uri));
CREATE INDEX claims_uri_idx ON claims (uri);
