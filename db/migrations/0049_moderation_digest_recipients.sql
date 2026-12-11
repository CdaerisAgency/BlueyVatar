-- Digest recipients already mailed on a run day, so a retry after a partial failure does not mail them again.
-- The key is the SHA-256 hex of the lowercased address; the address itself is not stored.
CREATE TABLE moderation_digest_recipients (
  run_day        date NOT NULL,
  recipient_key  text NOT NULL,
  sent_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_day, recipient_key)
);
