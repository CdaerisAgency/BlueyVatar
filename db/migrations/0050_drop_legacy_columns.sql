-- Drop columns that nothing reads or writes any more (cleanup ledger F-016).
-- bsky_avatar_sync.auto_sync: superseded by enabled in 0039; the account export stopped listing it.
-- images.license: the lexicon field is no longer written, and the indexer stopped copying it.
-- usage_alerts.sent_at: written by its default only, never read.
-- Deploy this only after the code that stopped using these columns is live in production:
-- an older indexer still names images.license in its writes and would fail.
ALTER TABLE bsky_avatar_sync DROP COLUMN auto_sync;
ALTER TABLE images DROP COLUMN license;
ALTER TABLE usage_alerts DROP COLUMN sent_at;
