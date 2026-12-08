DROP INDEX IF EXISTS idx_activity_feed_actor_identity;
DROP INDEX IF EXISTS idx_admin_audit_log_actor_identity;

ALTER TABLE vessel_messages DROP COLUMN IF EXISTS author_identity_id;
ALTER TABLE sales DROP COLUMN IF EXISTS sold_by_identity_id;
ALTER TABLE payment_refunds DROP COLUMN IF EXISTS requested_by_identity_id;
ALTER TABLE payments
  DROP COLUMN IF EXISTS refunded_by_identity_id,
  DROP COLUMN IF EXISTS recorded_by_identity_id;
ALTER TABLE invoices DROP COLUMN IF EXISTS created_by_identity_id;
ALTER TABLE charges
  DROP COLUMN IF EXISTS sold_by_identity_id,
  DROP COLUMN IF EXISTS recorded_by_identity_id;
ALTER TABLE broadcasts DROP COLUMN IF EXISTS sender_identity_id;
ALTER TABLE application_messages DROP COLUMN IF EXISTS author_identity_id;
ALTER TABLE permit_application_events DROP COLUMN IF EXISTS actor_identity_id;
ALTER TABLE activity_feed DROP COLUMN IF EXISTS actor_identity_id;
ALTER TABLE admin_audit_log DROP COLUMN IF EXISTS actor_identity_id;
