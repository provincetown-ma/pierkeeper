package finance

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// ConnectStatus is the Finances page's Stripe state.
type ConnectStatus struct {
	Configured       bool `json:"configured"` // server has Stripe keys
	Connected        bool `json:"connected"`  // a connected account exists
	ChargesEnabled   bool `json:"chargesEnabled"`
	DetailsSubmitted bool `json:"detailsSubmitted"`
}

// Connect creates (once) the tenant's Express connected account and returns a fresh
// Stripe-hosted onboarding link. tenant_stripe_accounts is a non-RLS platform table
// (Queries(), never WithTenantTx) — the webhook resolves account → tenant through it.
func (s *Service) Connect(ctx context.Context, tid uuid.UUID, municipalityName, refreshURL, returnURL string) (string, error) {
	if s.provider == nil {
		return "", ErrNotConfigured
	}
	q := s.store.Queries()
	row, err := q.GetStripeAccountForTenant(ctx, tid)
	accountID := ""
	switch {
	case err == nil:
		accountID = row.StripeAccountID
	case errors.Is(err, pgx.ErrNoRows):
		accountID, err = s.provider.CreateAccount(ctx, municipalityName)
		if err != nil {
			return "", err
		}
		if err := q.InsertStripeAccount(ctx, gen.InsertStripeAccountParams{TenantID: tid, StripeAccountID: accountID}); err != nil {
			return "", err
		}
	default:
		return "", err
	}
	return s.provider.CreateAccountLink(ctx, accountID, refreshURL, returnURL)
}

// Status reports the connection state, refreshing the stored flags from the provider
// (best-effort — a provider error returns the stored snapshot instead of failing the read).
func (s *Service) Status(ctx context.Context, tid uuid.UUID) (ConnectStatus, error) {
	st := ConnectStatus{Configured: s.provider != nil}
	row, err := s.store.Queries().GetStripeAccountForTenant(ctx, tid)
	if errors.Is(err, pgx.ErrNoRows) {
		return st, nil
	}
	if err != nil {
		return st, err
	}
	st.Connected, st.ChargesEnabled, st.DetailsSubmitted = true, row.ChargesEnabled, row.DetailsSubmitted
	if s.provider != nil {
		if acct, e := s.provider.GetAccount(ctx, row.StripeAccountID); e == nil {
			st.ChargesEnabled, st.DetailsSubmitted = acct.ChargesEnabled, acct.DetailsSubmitted
			_ = s.store.Queries().UpdateStripeAccountStatus(ctx, gen.UpdateStripeAccountStatusParams{
				StripeAccountID: row.StripeAccountID, ChargesEnabled: acct.ChargesEnabled, DetailsSubmitted: acct.DetailsSubmitted,
			})
		}
	}
	return st, nil
}

// HandleAccountUpdated ingests an account.updated webhook event. An unknown account id
// is a 0-row UPDATE — a silent no-op, so the webhook can always 200-ack.
func (s *Service) HandleAccountUpdated(ctx context.Context, accountID string, chargesEnabled, detailsSubmitted bool) error {
	return s.store.Queries().UpdateStripeAccountStatus(ctx, gen.UpdateStripeAccountStatusParams{
		StripeAccountID: accountID, ChargesEnabled: chargesEnabled, DetailsSubmitted: detailsSubmitted,
	})
}
