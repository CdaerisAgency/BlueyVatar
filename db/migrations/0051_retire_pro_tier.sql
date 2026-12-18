-- Retire the 'pro' tier. Pro merged into Plus, and 0036 kept 'pro' allowed while old instances rolled out.
-- Stored 'pro' rows become 'plus', which the code already reads them as, and 'pro' leaves both tier check constraints.
-- Run this after every web and delivery instance runs a build that no longer writes 'pro'. A later build that still
-- writes 'pro' fails the check constraint.
-- Not guarded: run it once per database, like the other migrations that re-add constraints.

UPDATE licenses SET tier = 'plus' WHERE tier = 'pro';
UPDATE subscriptions SET tier = 'plus' WHERE tier = 'pro';

ALTER TABLE licenses DROP CONSTRAINT licenses_tier_check;
ALTER TABLE licenses ADD CONSTRAINT licenses_tier_check
  CHECK (tier IN ('free', 'plus', 'business', 'enterprise'));

ALTER TABLE subscriptions DROP CONSTRAINT subscriptions_tier_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_tier_check
  CHECK (tier IN ('business', 'plus'));
