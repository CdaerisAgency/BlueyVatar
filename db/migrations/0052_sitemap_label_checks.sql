-- Outcome of the sitemap's Bluesky label check per account (F-091). Only the web sitemap writes it, so every
-- process reuses one result instead of asking the Bluesky API again. listed: the account passed the check.
CREATE TABLE sitemap_label_checks (
  did        text PRIMARY KEY,
  listed     boolean NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);
