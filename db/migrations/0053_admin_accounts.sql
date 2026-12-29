-- Admin accounts in the database (issue #483). Replaces the ADMIN_DIDS / ADMIN_TOTP_SECRET allow-list.
-- admin_accounts: one row per admin. Email, scrypt password hash, per-admin TOTP secret (encrypted), role, child-safety flag.
--   Soft delete via deleted_at. Only owners and admins are valid roles.
-- admin_invites: sign-up and setup links. Token is stored as SHA256 only. admin_id is set on a setup link for an
--   existing account (after an owner resets its authenticator); it is null for a new account. The row keeps the password
--   hash and candidate TOTP secret until the invitee confirms the first code. Using or revoking the link clears both.
-- admin_recovery_codes: 10 one-time codes per admin, stored as keyed HMAC.
-- admin_password_resets: one-hour reset links, token stored as SHA256.
-- admin_pending_signins: between the password step and the code step. Single use, five minutes.
-- admin_sessions: now keyed by admin_id. stepped_up_at records the last TOTP or recovery-code check for destructive actions.
-- admin_totp_used: keyed by admin_id.
-- reviewer_prefs: the did column becomes actor (an admin:<id> string, or cli).
-- admin_actions: adds the account-management actions to the action CHECK.

BEGIN;

CREATE TABLE admin_accounts (
  id                  bigserial PRIMARY KEY,
  email               text NOT NULL CHECK (email = lower(email) AND email <> ''),
  role                text NOT NULL CHECK (role IN ('owner', 'admin')),
  child_safety        boolean NOT NULL DEFAULT false,
  password_hash       text,
  totp_secret_enc     text,
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  password_changed_at timestamptz,
  last_sign_in_at     timestamptz,
  deleted_at          timestamptz,
  deleted_by          text
);
CREATE UNIQUE INDEX admin_accounts_email_active_idx ON admin_accounts (email) WHERE deleted_at IS NULL;
CREATE INDEX admin_accounts_owner_idx ON admin_accounts (id) WHERE role = 'owner' AND deleted_at IS NULL;

CREATE TABLE admin_invites (
  id               bigserial PRIMARY KEY,
  token_hash       char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  email            text NOT NULL CHECK (email = lower(email) AND email <> ''),
  role             text NOT NULL CHECK (role IN ('owner', 'admin')),
  invited_by       text NOT NULL,
  admin_id           bigint REFERENCES admin_accounts (id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  password_hash    text,
  totp_candidate_enc text,
  used_at          timestamptz,
  revoked_at       timestamptz
);
CREATE UNIQUE INDEX admin_invites_open_email_idx ON admin_invites (email) WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE TABLE admin_recovery_codes (
  id          bigserial PRIMARY KEY,
  admin_id    bigint NOT NULL REFERENCES admin_accounts (id) ON DELETE CASCADE,
  code_hash   char(64) NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  used_at     timestamptz,
  UNIQUE (admin_id, code_hash)
);

CREATE TABLE admin_password_resets (
  token_hash  char(64) PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  admin_id    bigint NOT NULL REFERENCES admin_accounts (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX admin_password_resets_admin_idx ON admin_password_resets (admin_id);

CREATE TABLE admin_pending_signins (
  token_hash         char(64) PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  admin_id           bigint NOT NULL REFERENCES admin_accounts (id) ON DELETE CASCADE,
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL
);

-- Existing sessions were keyed by DID and cannot map to an admin account. Ending them is intended.
DELETE FROM admin_sessions;
DROP INDEX admin_sessions_did_idx;
ALTER TABLE admin_sessions DROP COLUMN did;
ALTER TABLE admin_sessions ADD COLUMN admin_id bigint NOT NULL REFERENCES admin_accounts (id) ON DELETE CASCADE;
ALTER TABLE admin_sessions ADD COLUMN stepped_up_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX admin_sessions_admin_idx ON admin_sessions (admin_id, expires_at);

DROP TABLE admin_totp_used;
CREATE TABLE admin_totp_used (
  admin_id  bigint NOT NULL REFERENCES admin_accounts (id) ON DELETE CASCADE,
  step      bigint NOT NULL,
  used_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (admin_id, step)
);

ALTER TABLE reviewer_prefs RENAME COLUMN did TO actor;

ALTER TABLE admin_actions DROP CONSTRAINT IF EXISTS admin_actions_action_check;
ALTER TABLE admin_actions ADD CONSTRAINT admin_actions_action_check CHECK (action IN
  ('block_image', 'unblock_image', 'takedown', 'suspend', 'unsuspend', 'dismiss_report', 'appeal_upheld', 'appeal_overturned',
   'acknowledge', 'rating_change', 'warn', 'escalate', 'reverse', 'comment', 'tag', 'reveal_image', 'divert', 'notice_sent',
   'effect_offer_create', 'effect_offer_change', 'effect_offer_end', 'settings_change', 'asset_change',
   'admin_invite', 'admin_invite_accept', 'admin_invite_revoke', 'admin_role_change', 'admin_child_safety_change',
   'admin_authenticator_reset', 'admin_password_change', 'admin_password_reset', 'admin_recovery_regenerate',
   'admin_remove', 'admin_emergency', 'admin_sign_out_all'));

COMMIT;
