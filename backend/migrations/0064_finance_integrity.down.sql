-- The 0063 application resolved cancellation by a holder's newest pending payment.
-- Rolling back while a holder has several live invoice sessions would restore that
-- ambiguity and could cancel the wrong one. Drain/expire those attempts first.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM payments
        WHERE method = 'card' AND status = 'pending'
        GROUP BY tenant_id, holder_user_id
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'cannot roll back finance integrity with multiple pending checkouts for one holder';
    END IF;
    IF EXISTS (
        SELECT 1 FROM payments
        WHERE method = 'card' AND status = 'pending'
          AND (
              stripe_checkout_session_id IS NULL OR stripe_checkout_session_id = ''
              OR checkout_url IS NULL OR checkout_url = ''
          )
    ) THEN
        RAISE EXCEPTION 'cannot roll back finance integrity with an unattached pending checkout';
    END IF;
END;
$$;

DROP TRIGGER charges_no_active_checkout ON charges;
DROP FUNCTION reject_charge_change_during_checkout();

DROP TABLE payment_refunds;

ALTER TABLE payments DROP CONSTRAINT payments_tenant_checkout_holder_key;
ALTER TABLE payments DROP CONSTRAINT payments_tenant_id_key;
ALTER TABLE payments DROP CONSTRAINT payments_tenant_holder_key;
ALTER TABLE invoices DROP CONSTRAINT invoices_tenant_holder_key;
ALTER TABLE charges DROP CONSTRAINT charges_tenant_holder_key;
ALTER TABLE invoices DROP CONSTRAINT invoices_tenant_id_id_holder_key;
ALTER TABLE users DROP CONSTRAINT users_tenant_id_id_key;

DROP INDEX payments_stripe_intent_key;
DROP INDEX payments_one_pending_checkout_per_invoice;
ALTER TABLE payments DROP COLUMN checkout_account_id;
ALTER TABLE payments DROP COLUMN checkout_email;
ALTER TABLE payments DROP COLUMN checkout_cancel_url;
ALTER TABLE payments DROP COLUMN checkout_success_url;
ALTER TABLE payments DROP COLUMN checkout_url;
ALTER TABLE payments DROP COLUMN checkout_invoice_id;
