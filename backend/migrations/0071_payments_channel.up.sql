-- payments.method used to mean two things: the instrument (a card) AND "this is the
-- online Stripe attempt". A bank debit (us_bank_account) is an online attempt that is
-- not a card. channel now says HOW a payment arrived; method says only the instrument.
-- Every query and guard that means "the online attempt" tests channel = 'online'.
ALTER TABLE payments
    ADD COLUMN channel text NOT NULL DEFAULT 'offline'
        CHECK (channel IN ('online','offline'));

-- Before this migration, every card payment came through Stripe Checkout.
UPDATE payments SET channel = 'online' WHERE method = 'card';

-- A bank debit is a new instrument. It can be accepted and still be clearing at the
-- bank, which is the new 'processing' status.
ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check
    CHECK (method IN ('card','us_bank_account','cash','check','other'));
ALTER TABLE payments DROP CONSTRAINT payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending','processing','succeeded','failed','refunded'));

-- The time the bank returned a debit that the ledger had already accepted.
ALTER TABLE payments ADD COLUMN ach_failed_at timestamptz;

-- The 0064 backstops, keyed on the channel instead of the instrument. Everything else
-- is the same as in 0064.
DROP INDEX payments_one_pending_checkout_per_invoice;
CREATE UNIQUE INDEX payments_one_pending_checkout_per_invoice
    ON payments (checkout_invoice_id)
    WHERE channel = 'online' AND status = 'pending' AND checkout_invoice_id IS NOT NULL;

CREATE OR REPLACE FUNCTION reject_charge_change_during_checkout() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    target_invoice uuid;
BEGIN
    IF OLD.invoice_id IS NOT NULL THEN
        PERFORM 1 FROM invoices WHERE id = OLD.invoice_id FOR SHARE;
        IF EXISTS (
            SELECT 1 FROM payments
            WHERE tenant_id = OLD.tenant_id
              AND channel = 'online' AND status = 'pending'
              AND (
                  checkout_invoice_id = OLD.invoice_id
                  OR (checkout_invoice_id IS NULL AND holder_user_id = OLD.holder_user_id)
              )
        ) THEN
            RAISE EXCEPTION 'invoice has an active checkout'
                USING ERRCODE = '23514', CONSTRAINT = 'charges_no_active_checkout';
        END IF;
    END IF;

    IF TG_OP <> 'DELETE' THEN
        target_invoice := NEW.invoice_id;
        IF target_invoice IS NOT NULL AND target_invoice IS DISTINCT FROM OLD.invoice_id THEN
            PERFORM 1 FROM invoices WHERE id = target_invoice FOR SHARE;
            IF EXISTS (
                SELECT 1 FROM payments
                WHERE tenant_id = NEW.tenant_id
                  AND channel = 'online' AND status = 'pending'
                  AND (
                      checkout_invoice_id = target_invoice
                      OR (checkout_invoice_id IS NULL AND holder_user_id = NEW.holder_user_id)
                  )
            ) THEN
                RAISE EXCEPTION 'invoice has an active checkout'
                    USING ERRCODE = '23514', CONSTRAINT = 'charges_no_active_checkout';
            END IF;
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;
