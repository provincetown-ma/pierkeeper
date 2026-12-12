-- Email delivery/open/click tracking (migration 0057). email_messages + email_events are
-- tenant-scoped (RLS) so all writes/reads here run inside WithTenantTx — EXCEPT
-- EmailMessageForProvider, which calls a SECURITY DEFINER function to resolve a webhook's
-- provider MessageID to its tenant (the app role can't read email_messages cross-tenant).

-- name: InsertEmailMessage :one
INSERT INTO email_messages (
    tenant_id, provider_message_id, kind, subject, recipient_email,
    recipient_user_id, application_id, permit_id, application_message_id, invoice_id
) VALUES (
    sqlc.arg(tenant_id), sqlc.narg(provider_message_id), sqlc.arg(kind), sqlc.arg(subject),
    sqlc.arg(recipient_email), sqlc.narg(recipient_user_id), sqlc.narg(application_id),
    sqlc.narg(permit_id), sqlc.narg(application_message_id), sqlc.narg(invoice_id)
)
RETURNING id;

-- NB: resolving a Postmark MessageID to (email_message_id, tenant_id) is done with a hand-written
-- pgx query against the SECURITY DEFINER email_message_for_provider() (sqlc can't infer its columns,
-- same as identity_memberships()) — see internal/db Store.EmailMessageTenant.

-- name: InsertEmailEvent :exec
INSERT INTO email_events (tenant_id, email_message_id, type, occurred_at, clicked_url, client_info)
VALUES (sqlc.arg(tenant_id), sqlc.arg(email_message_id), sqlc.arg(type), sqlc.arg(occurred_at),
        sqlc.narg(clicked_url), sqlc.arg(client_info));

-- name: ApplyDeliveredEvent :exec
UPDATE email_messages SET delivered_at = sqlc.arg(at) WHERE id = sqlc.arg(id);

-- name: ApplyOpenedEvent :exec
UPDATE email_messages
SET first_opened_at = COALESCE(first_opened_at, sqlc.arg(at)),
    last_opened_at  = sqlc.arg(at),
    open_count      = open_count + 1
WHERE id = sqlc.arg(id);

-- name: ApplyClickedEvent :exec
UPDATE email_messages
SET first_clicked_at = COALESCE(first_clicked_at, sqlc.arg(at)),
    last_clicked_at  = sqlc.arg(at),
    click_count      = click_count + 1
WHERE id = sqlc.arg(id);

-- name: ApplyBouncedEvent :exec
UPDATE email_messages SET bounced_at = sqlc.arg(at) WHERE id = sqlc.arg(id);

-- name: ListEmailMessagesForApplication :many
SELECT id, provider_message_id, kind, subject, recipient_email, recipient_user_id,
       application_id, permit_id, application_message_id,
       delivered_at, first_opened_at, last_opened_at, open_count,
       first_clicked_at, last_clicked_at, click_count, bounced_at, created_at
FROM email_messages
WHERE application_id = sqlc.arg(application_id)
ORDER BY created_at;

-- name: ListEmailEventsForApplication :many
SELECT e.id, e.email_message_id, e.type, e.occurred_at, e.clicked_url, e.client_info
FROM email_events e
JOIN email_messages m ON m.id = e.email_message_id
WHERE m.application_id = sqlc.arg(application_id)
ORDER BY e.occurred_at;

-- name: ListEmailMessagesForRecord :many
-- Every tracked email about a permit record, matched by permit id OR application id: a
-- status email links by application, the invoice and refund emails link by whichever the
-- first covered line carries, and the granted email carries both.
SELECT id, kind, subject, recipient_email, application_message_id, created_at,
       delivered_at, first_opened_at, last_opened_at, open_count,
       first_clicked_at, last_clicked_at, click_count, bounced_at
FROM email_messages
WHERE (sqlc.narg(permit_id)::uuid IS NOT NULL AND permit_id = sqlc.narg(permit_id))
   OR (sqlc.narg(application_id)::uuid IS NOT NULL AND application_id = sqlc.narg(application_id))
ORDER BY created_at, id;

-- name: ListEmailEventsForRecord :many
-- The delivery events of every email ListEmailMessagesForRecord returns (same match), for
-- the delivery timeline an admin reads on the record's history.
SELECT e.email_message_id, e.type, e.occurred_at, e.clicked_url
FROM email_events e
JOIN email_messages m ON m.id = e.email_message_id
WHERE (sqlc.narg(permit_id)::uuid IS NOT NULL AND m.permit_id = sqlc.narg(permit_id))
   OR (sqlc.narg(application_id)::uuid IS NOT NULL AND m.application_id = sqlc.narg(application_id))
ORDER BY e.occurred_at, e.id;

-- name: ListEmailMessagesForInvoice :many
-- Every email that delivered this invoice (the invoice email, a reminder, a welcome email that
-- carried it), oldest first. tracked = the provider was asked to report opens and clicks.
SELECT id, kind, recipient_email, created_at, provider_message_id,
       delivered_at, first_opened_at, open_count, first_clicked_at, bounced_at
FROM email_messages
WHERE invoice_id = sqlc.arg(invoice_id)
ORDER BY created_at, id;

-- name: LastEmailForInvoices :many
-- When each of the tenant's invoices was last emailed (the admin invoice list).
SELECT DISTINCT ON (invoice_id) invoice_id::uuid AS invoice_id, created_at, delivered_at, first_opened_at, bounced_at
FROM email_messages
WHERE invoice_id IS NOT NULL
ORDER BY invoice_id, created_at DESC;

-- name: HasPermitEmailForTerm :one
-- Reports whether a renewal_notice or renewal_warning email already exists for this permit's
-- current period_end term (identified by the formatted date in subject).
SELECT EXISTS (
    SELECT 1 FROM email_messages
    WHERE permit_id = sqlc.arg(permit_id)::uuid
      AND kind = sqlc.arg(kind)
      AND strpos(subject, sqlc.arg(term_date)::text) > 0
) AS sent;
