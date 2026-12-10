-- family_id ties together every token rotated from one login (one "session").
-- revoked_reason separates a replayed token from one revoked by a bulk logout.
ALTER TABLE refresh_tokens
  ADD COLUMN family_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN revoked_reason text
    CHECK (revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'user_inactive'));

UPDATE refresh_tokens SET revoked_reason = 'logout' WHERE revoked_at IS NOT NULL;

ALTER TABLE refresh_tokens
  ADD CONSTRAINT refresh_tokens_revocation_check CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL));

CREATE INDEX refresh_tokens_session_idx ON refresh_tokens (user_id, family_id);
