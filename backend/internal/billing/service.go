// Package billing holds the billing domain: the tenant product/service catalog (B2),
// and later invoices + Stripe Connect payments. The catalog tables are tenant-scoped
// (RLS), so everything runs inside WithTenantTx.
package billing

import (
	"context"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

type Service struct{ store *db.Store }

func NewService(store *db.Store) *Service { return &Service{store: store} }

// Product is a catalog item: a price (integer cents, USD) + a GL accounting code.
type Product struct {
	ID          uuid.UUID `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	PriceCents  int       `json:"priceCents"`
	GLCode      string    `json:"glCode"`
	Active      bool      `json:"active"`
}

func (s *Service) List(ctx context.Context, tid uuid.UUID) ([]Product, error) {
	var out []Product
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		rows, e := q.ListProducts(ctx)
		for _, r := range rows {
			out = append(out, Product{ID: r.ID, Name: r.Name, Description: r.Description, PriceCents: int(r.PriceCents), GLCode: r.GlCode, Active: r.Active})
		}
		return e
	})
	return out, err
}

type CreateInput struct {
	Name, Description, GLCode string
	PriceCents               int
	Active                   bool
}

func (s *Service) Create(ctx context.Context, tid uuid.UUID, in CreateInput) (Product, error) {
	var out Product
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		r, e := q.CreateProduct(ctx, gen.CreateProductParams{
			TenantID: tid, Name: in.Name, Description: in.Description,
			PriceCents: int32(in.PriceCents), GlCode: in.GLCode, Active: in.Active,
		})
		if e != nil {
			return e
		}
		out = Product{ID: r.ID, Name: r.Name, Description: r.Description, PriceCents: int(r.PriceCents), GLCode: r.GlCode, Active: r.Active}
		return nil
	})
	return out, err
}

type UpdateInput struct {
	Name, Description, GLCode *string
	PriceCents               *int
	Active                   *bool
}

func (s *Service) Update(ctx context.Context, tid, id uuid.UUID, in UpdateInput) error {
	var price *int32
	if in.PriceCents != nil {
		v := int32(*in.PriceCents)
		price = &v
	}
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		return q.UpdateProduct(ctx, gen.UpdateProductParams{
			ID: id, Name: in.Name, Description: in.Description, GlCode: in.GLCode, PriceCents: price, Active: in.Active,
		})
	})
}

func (s *Service) Delete(ctx context.Context, tid, id uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		return q.DeleteProduct(ctx, id)
	})
}
