package db

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// EmailMessageTenant resolves a provider MessageID (Postmark) to its email_messages row id and
// tenant — the Postmark open/click webhook arrives with only the MessageID and no tenant/host
// context. email_messages is FORCE RLS and the app role is NOBYPASSRLS, so this goes through the
// SECURITY DEFINER email_message_for_provider() function (migration 0057), mirroring
// auth.Service.ListMemberships' use of identity_memberships(). Returns ok=false for unknown ids.
func (s *Store) EmailMessageTenant(ctx context.Context, providerID string) (messageID, tenantID uuid.UUID, ok bool, err error) {
	row := s.pool.QueryRow(ctx,
		`SELECT email_message_id, tenant_id FROM email_message_for_provider($1)`, providerID)
	if e := row.Scan(&messageID, &tenantID); errors.Is(e, pgx.ErrNoRows) {
		return uuid.Nil, uuid.Nil, false, nil
	} else if e != nil {
		return uuid.Nil, uuid.Nil, false, e
	}
	return messageID, tenantID, true, nil
}
