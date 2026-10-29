package auth

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// handoffTTL is short: the token is consumed immediately by the redirect to the tenant host.
const handoffTTL = 60 * time.Second

// MintHandoff creates a one-time, tenant-bound token for (identity, tenant) IFF the identity has
// a membership there. Returns the raw token; the caller redirects to the tenant host's
// /auth/accept?token=... . The raw token only ever rides in that URL — it is hashed at rest.
func (s *Service) MintHandoff(ctx context.Context, identityID, tenantID uuid.UUID) (string, error) {
	return s.MintTestHandoff(ctx, identityID, tenantID, "", time.Time{})
}

// MintTestHandoff preserves test provenance across the normal host-bound handoff.
func (s *Service) MintTestHandoff(ctx context.Context, identityID, tenantID uuid.UUID, grant string, expires time.Time) (string, error) {
	var ok bool
	if e := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		_, err := q.GetMembership(ctx, gen.GetMembershipParams{IdentityID: identityID, TenantID: tenantID})
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		ok = true
		return nil
	}); e != nil {
		return "", e
	}
	if !ok {
		return "", ErrInvalidCredentials // no membership -> refuse the handoff
	}
	raw, err := NewToken()
	if err != nil {
		return "", err
	}
	err = s.store.Queries().InsertHandoffToken(ctx, gen.InsertHandoffTokenParams{
		TokenHash: HashToken(raw), IdentityID: identityID, TenantID: tenantID,
		ExpiresAt:      pgtype.Timestamptz{Time: s.now().Add(handoffTTL), Valid: true},
		TestLoginGrant: grant, TestLoginExpiresAt: pgtype.Timestamptz{Time: expires, Valid: grant != ""},
	})
	if err != nil {
		return "", err
	}
	return raw, nil
}

// ConsumeHandoff validates + single-uses a handoff token, returning the identity id IFF the
// token's tenant matches expectedTenant (the resolved host's tenant). Replay/expiry/wrong-tenant
// all yield ErrInvalidToken.
func (s *Service) ConsumeHandoff(ctx context.Context, rawToken string, expectedTenant uuid.UUID) (uuid.UUID, error) {
	row, err := s.ConsumeTestHandoff(ctx, rawToken, expectedTenant)
	return row.IdentityID, err
}

// ConsumeTestHandoff returns stored provenance; it never trusts a query parameter.
func (s *Service) ConsumeTestHandoff(ctx context.Context, rawToken string, expectedTenant uuid.UUID) (gen.ConsumeHandoffTokenRow, error) {
	row, err := s.store.Queries().ConsumeHandoffToken(ctx, HashToken(rawToken))
	if errors.Is(err, pgx.ErrNoRows) {
		return gen.ConsumeHandoffTokenRow{}, ErrInvalidToken
	}
	if err != nil {
		return gen.ConsumeHandoffTokenRow{}, err
	}
	if row.TenantID != expectedTenant {
		return gen.ConsumeHandoffTokenRow{}, ErrInvalidToken
	}
	return row, nil
}
