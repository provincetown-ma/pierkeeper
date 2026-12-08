-- Record the global identity for staff mutations performed by a Superuser without a town user row.
ALTER TABLE admin_audit_log
  ADD COLUMN actor_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;
CREATE INDEX idx_admin_audit_log_actor_identity
  ON admin_audit_log (tenant_id, actor_identity_id);

ALTER TABLE activity_feed
  ADD COLUMN actor_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;
CREATE INDEX idx_activity_feed_actor_identity
  ON activity_feed (tenant_id, actor_identity_id);

ALTER TABLE permit_application_events
  ADD COLUMN actor_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE application_messages
  ADD COLUMN author_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE broadcasts
  ADD COLUMN sender_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE charges
  ADD COLUMN recorded_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  ADD COLUMN sold_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE invoices
  ADD COLUMN created_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE payments
  ADD COLUMN recorded_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  ADD COLUMN refunded_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE payment_refunds
  ADD COLUMN requested_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE sales
  ADD COLUMN sold_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;

ALTER TABLE vessel_messages
  ADD COLUMN author_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL;
