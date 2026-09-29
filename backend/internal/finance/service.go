// Package finance holds the money-configuration side of the platform: the GL-code
// registry (the strict list every charge's accounting code comes from), per-tenant
// finance settings (convenience fee), and Stripe Connect onboarding. Payment
// collection itself (checkout, webhook-driven settlement) builds on this in later
// slices. GL codes + settings are tenant-scoped (RLS → WithTenantTx); the Stripe
// account link table is a non-RLS platform table (webhook resolution — see 0062).
package finance

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
)

var (
	// ErrBadRequest covers invalid registry/settings input (empty code, bad enum, …).
	ErrBadRequest = errors.New("invalid finance input")
	// ErrDuplicateCode is a rename collision with another registry entry (→ 409).
	ErrDuplicateCode = errors.New("gl code already in use")
	// ErrNotFound: unknown registry id (→ 404).
	ErrNotFound = errors.New("gl code not found")
	// ErrNotConfigured: the server has no Stripe keys (→ 503 on connect).
	ErrNotConfigured = errors.New("payments not configured")
	// ErrAccountCreationIntentExpired means Stripe may have created an account,
	// but the durable retry is older than the API v2 idempotency window. An
	// operator must reconcile it rather than risk creating a duplicate account.
	ErrAccountCreationIntentExpired = errors.New("stripe account creation is unresolved and its idempotency key has expired")
	// ErrContactEmailRequired means account creation was attempted without a usable
	// municipal contact email. It is deliberately NOT defaulted from the signed-in
	// admin: the value becomes the town's Stripe sign-in identity and is frozen onto
	// the creation intent, and Harbor Master offers no way to change it afterward.
	ErrContactEmailRequired = errors.New("a municipal contact email is required to create the stripe account")
	// ErrAccountInUse means the municipality has already taken money through this Stripe
	// account, or the account is live. The link must stay, because the account holds the
	// record of those payments.
	ErrAccountInUse = errors.New("the stripe account is in use and cannot be disconnected")
	// ErrNotConnected means the municipality has no Stripe connected account yet (→ 409).
	ErrNotConnected = errors.New("the municipality has no stripe account")
)

type Service struct {
	store    *db.Store
	provider PaymentProvider // nil ⇒ online payments not configured
	// The service calls onRefunded after the transaction that flipped a payment to
	// refunded commits. It calls it once per flip. The applications package injects it,
	// because that package owns applicant email (the mirror of SetCardPaymentsAvailable).
	// Nil means no-op. If the notifier fails, nothing re-sends it: the ledger is the record.
	onRefunded func(ctx context.Context, tenantID, paymentID uuid.UUID)
	// The service calls onBankFailed after the transaction that reversed a returned bank
	// debit commits, once per reversal (the holder and harbormaster emails). Nil means no-op.
	onBankFailed func(ctx context.Context, tenantID, paymentID uuid.UUID)
}

func NewService(store *db.Store, provider PaymentProvider) *Service {
	return &Service{store: store, provider: provider}
}

// SetRefundNotifier wires what happens after a payment becomes fully refunded (the refund
// email). It runs post-commit and best-effort: it can never roll money back.
func (s *Service) SetRefundNotifier(fn func(ctx context.Context, tenantID, paymentID uuid.UUID)) {
	s.onRefunded = fn
}

// SetBankFailureNotifier wires what happens after a bank payment that counted as paid is
// returned by the bank (the "bank payment failed" emails). It runs post-commit and
// best-effort, and only for the event that made the change, never for a re-delivery.
func (s *Service) SetBankFailureNotifier(fn func(ctx context.Context, tenantID, paymentID uuid.UUID)) {
	s.onBankFailed = fn
}

// notifyRefunded is the nil-safe, applied-gated call. Callers pass the `applied` result of
// applyRefundTx so a re-delivered webhook (0 rows updated) never emails twice.
func (s *Service) notifyRefunded(ctx context.Context, tenantID, paymentID uuid.UUID, applied bool) {
	if applied && s.onRefunded != nil {
		s.onRefunded(ctx, tenantID, paymentID)
	}
}

// GLCode is one registry entry.
type GLCode struct {
	ID          uuid.UUID `json:"id"`
	Code        string    `json:"code"`
	Description string    `json:"description"`
	Active      bool      `json:"active"`
}

// ListGLCodes returns the whole registry, ordered by code.
func (s *Service) ListGLCodes(ctx context.Context, tid uuid.UUID) ([]GLCode, error) {
	out := []GLCode{}
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListGLCodes(ctx)
		if e != nil {
			return e
		}
		for _, r := range rows {
			out = append(out, GLCode{ID: r.ID, Code: r.Code, Description: r.Description, Active: r.Active})
		}
		return nil
	})
	return out, err
}

// UpsertGLCode find-or-creates an entry: an existing code returns the existing row
// (reactivated; description updated only when non-empty). The find-or-create combobox
// and SeedMooringType both go through this.
func (s *Service) UpsertGLCode(ctx context.Context, tid uuid.UUID, code, description string) (GLCode, error) {
	code = strings.TrimSpace(code)
	if code == "" {
		return GLCode{}, ErrBadRequest
	}
	var out GLCode
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.UpsertGLCode(ctx, gen.UpsertGLCodeParams{TenantID: tid, Code: code, Description: strings.TrimSpace(description)})
		if e != nil {
			return e
		}
		out = GLCode{ID: r.ID, Code: r.Code, Description: r.Description, Active: r.Active}
		return nil
	})
	return out, err
}

// UpdateGLCode partially edits an entry. Renaming propagates to the permit types that
// reference it (FK); past charges keep their snapshotted text.
func (s *Service) UpdateGLCode(ctx context.Context, tid, id uuid.UUID, code, description *string, active *bool) (GLCode, error) {
	if code != nil {
		c := strings.TrimSpace(*code)
		if c == "" {
			return GLCode{}, ErrBadRequest
		}
		code = &c
	}
	var out GLCode
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.UpdateGLCode(ctx, gen.UpdateGLCodeParams{ID: id, Code: code, Description: description, Active: active})
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if e != nil {
			return e
		}
		out = GLCode{ID: r.ID, Code: r.Code, Description: r.Description, Active: r.Active}
		return nil
	})
	if pgerr.IsUniqueViolation(err) {
		return GLCode{}, ErrDuplicateCode
	}
	return out, err
}
