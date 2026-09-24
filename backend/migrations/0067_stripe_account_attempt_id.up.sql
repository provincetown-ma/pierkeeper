-- Each attempt to create a Stripe account gets its own identifier.
--
-- The idempotency key used to be "hm-connect-account:<tenant UUID>", which is fixed for
-- each municipality. That protected the gap between the create call at Stripe and the
-- local insert: a retry sent the same key with the same frozen parameters, so Stripe
-- replayed the first account instead of creating a second one.
--
-- It also made the disconnect action fail. After an administrator disconnects and
-- connects again with a different email address, the same key carries different
-- parameters, and Stripe answers:
--   "Idempotency keys can only be reused with the same parameters they were first used
--    with."
-- The municipality could never connect again.
--
-- attempt_id fixes both. A retry reads the same intent row, so the key does not change. A
-- new attempt (the intent is deleted on success and on disconnect) gets a new key, so
-- Stripe creates a new account.
ALTER TABLE tenant_stripe_account_creation_intents
    ADD COLUMN attempt_id uuid NOT NULL DEFAULT gen_random_uuid();
