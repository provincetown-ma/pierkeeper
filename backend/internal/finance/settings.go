package finance

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// Convenience-fee defaults: Stripe's standard card pricing (2.9% + 30¢), prefilled so a
// pass-through town starts at cost recovery. Stored per tenant in finance_settings.
const (
	FeeModeAbsorb      = "absorb"
	FeeModePassThrough = "pass_through"

	DefaultFeePercentBp  = 290
	DefaultFeeFixedCents = 30
)

// FinanceSettings is the per-tenant money configuration (convenience fee for now).
type FinanceSettings struct {
	Mode       string     `json:"convenienceFeeMode"`
	PercentBp  int        `json:"convenienceFeePercentBp"`
	FixedCents int        `json:"convenienceFeeFixedCents"`
	GLCodeID   *uuid.UUID `json:"convenienceFeeGlCodeId"`
	GLCode     *string    `json:"convenienceFeeGlCode"` // resolved text (read-only)
}

func defaultSettings() FinanceSettings {
	return FinanceSettings{Mode: FeeModeAbsorb, PercentBp: DefaultFeePercentBp, FixedCents: DefaultFeeFixedCents}
}

// GetSettings returns the tenant's finance settings, or the documented defaults when
// no row exists yet (a save creates it — the harbor_settings upsert pattern).
func (s *Service) GetSettings(ctx context.Context, tid uuid.UUID) (FinanceSettings, error) {
	out := defaultSettings()
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.GetFinanceSettings(ctx, tid)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		}
		if e != nil {
			return e
		}
		out = FinanceSettings{Mode: r.ConvenienceFeeMode, PercentBp: int(r.ConvenienceFeePercentBp), FixedCents: int(r.ConvenienceFeeFixedCents), GLCode: r.ConvenienceFeeGlCode}
		if r.ConvenienceFeeGlCodeID.Valid {
			id := uuid.UUID(r.ConvenienceFeeGlCodeID.Bytes)
			out.GLCodeID = &id
		}
		return nil
	})
	return out, err
}

// SaveSettings validates + upserts the tenant's finance settings. pass_through
// requires a GL code for the fee line (and it must be a registry entry visible under
// this tenant's RLS); check + write run in ONE tenant tx.
func (s *Service) SaveSettings(ctx context.Context, tid uuid.UUID, in FinanceSettings) (FinanceSettings, error) {
	if in.Mode != FeeModeAbsorb && in.Mode != FeeModePassThrough {
		return FinanceSettings{}, ErrBadRequest
	}
	if in.PercentBp < 0 || in.FixedCents < 0 {
		return FinanceSettings{}, ErrBadRequest
	}
	// A rate of 100% or more cannot be passed through: the fee is grossed up so the
	// municipality nets the invoice, and at 100% every cent added is taken again, so no
	// finite total ever nets it. Reject it here rather than let the fee silently fall back.
	if in.PercentBp >= 10000 {
		return FinanceSettings{}, ErrBadRequest
	}
	if in.Mode == FeeModePassThrough && in.GLCodeID == nil {
		return FinanceSettings{}, ErrBadRequest
	}
	glID := pgtype.UUID{}
	if in.GLCodeID != nil {
		glID = pgtype.UUID{Bytes: *in.GLCodeID, Valid: true}
	}
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		if in.GLCodeID != nil {
			if _, e := q.GetGLCode(ctx, *in.GLCodeID); e != nil {
				if errors.Is(e, pgx.ErrNoRows) {
					return ErrBadRequest
				}
				return e
			}
		}
		return q.UpsertFinanceSettings(ctx, gen.UpsertFinanceSettingsParams{
			TenantID: tid, ConvenienceFeeMode: in.Mode,
			ConvenienceFeePercentBp:  int32(in.PercentBp),
			ConvenienceFeeFixedCents: int32(in.FixedCents),
			ConvenienceFeeGlCodeID:   glID,
		})
	})
	if err != nil {
		return FinanceSettings{}, err
	}
	return s.GetSettings(ctx, tid)
}
