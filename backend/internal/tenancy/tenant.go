package tenancy

import (
	"context"

	"github.com/google/uuid"
)

type Tenant struct {
	ID                  uuid.UUID
	Slug                string
	Name                string
	PrimaryColor        string
	LogoURL             *string
	Tier                string
	TransactionFeeCents int32
	Features            *Features
}

// EffectiveFeatures returns the tenant's enabled feature flags, defaulting to all enabled.
func (t *Tenant) EffectiveFeatures() Features {
	if t == nil || t.Features == nil {
		return DefaultActiveFeatures()
	}
	return *t.Features
}

// AllowsChart reports whether the harbor chart feature is enabled.
func (t *Tenant) AllowsChart() bool { return t.EffectiveFeatures().Chart }

// AllowsTownSheet reports whether the TownSheet feature is enabled.
func (t *Tenant) AllowsTownSheet() bool { return t.EffectiveFeatures().TownSheet }

// AllowsMessaging reports whether messaging is enabled.
func (t *Tenant) AllowsMessaging() bool { return t.EffectiveFeatures().Messaging }

// AllowsWaitlists reports whether waitlists are enabled.
func (t *Tenant) AllowsWaitlists() bool { return t.EffectiveFeatures().Waitlists }

// AllowsPermits reports whether permits are enabled.
func (t *Tenant) AllowsPermits() bool { return t.EffectiveFeatures().Permits }

type ctxKey struct{}

func WithTenant(ctx context.Context, t *Tenant) context.Context {
	return context.WithValue(ctx, ctxKey{}, t)
}

// FromContext returns the resolved tenant, or (nil,false) in platform context.
func FromContext(ctx context.Context) (*Tenant, bool) {
	t, ok := ctx.Value(ctxKey{}).(*Tenant)
	return t, ok && t != nil
}
