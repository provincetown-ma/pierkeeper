-- Reverting returns the idempotency key to one fixed key for each municipality, which
-- stops a municipality from connecting again after a disconnect.
ALTER TABLE tenant_stripe_account_creation_intents
    DROP COLUMN IF EXISTS attempt_id;
