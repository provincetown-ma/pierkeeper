package tenancy

import (
	"context"

	"github.com/google/uuid"
)

type Tenant struct {
	ID           uuid.UUID
	Slug         string
	Name         string
	PrimaryColor string
	LogoURL      *string
}

type ctxKey struct{}

func WithTenant(ctx context.Context, t *Tenant) context.Context {
	return context.WithValue(ctx, ctxKey{}, t)
}

// FromContext returns the resolved tenant, or (nil,false) in platform context.
func FromContext(ctx context.Context) (*Tenant, bool) {
	t, ok := ctx.Value(ctxKey{}).(*Tenant)
	return t, ok && t != nil
}
