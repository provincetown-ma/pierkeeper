-- The old schema cannot hold a bank payment or a clearing one. Refuse, so no payment
-- record is lost or changed in silence. Reconcile those rows first.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM payments
        WHERE method = 'us_bank_account' OR status = 'processing'
    ) THEN
        RAISE EXCEPTION 'bank or processing payments exist; reconcile them before reverting migration 0071';
    END IF;
END;
$$;

-- Restore the 0064 definitions, keyed on the instrument.
DROP INDEX payments_one_pending_checkout_per_invoice;
CREATE UNIQUE INDEX payments_one_pending_checkout_per_invoice
    ON payments (checkout_invoice_id)
    WHERE method = 'card' AND status = 'pending' AND checkout_invoice_id IS NOT NULL;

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
              AND method = 'card' AND status = 'pending'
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
                  AND method = 'card' AND status = 'pending'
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

ALTER TABLE payments DROP CONSTRAINT payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending','succeeded','failed','refunded'));
ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check
    CHECK (method IN ('card','cash','check','other'));

ALTER TABLE payments DROP COLUMN ach_failed_at;
ALTER TABLE payments DROP COLUMN channel;
