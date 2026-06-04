package api

import (
	"context"

	"github.com/arelenglish/harbor_master/backend/internal/billing"
)

func productToAPI(p billing.Product) Product {
	d := p.Description
	return Product{Id: p.ID, Name: p.Name, Description: &d, PriceCents: p.PriceCents, GlCode: p.GLCode, Active: p.Active}
}

func (s *Server) ListProducts(ctx context.Context, _ ListProductsRequestObject) (ListProductsResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	ps, err := s.billing.List(ctx, tid)
	if err != nil {
		return nil, err
	}
	out := make([]Product, 0, len(ps))
	for _, p := range ps {
		out = append(out, productToAPI(p))
	}
	return ListProducts200JSONResponse(out), nil
}

func (s *Server) CreateProduct(ctx context.Context, req CreateProductRequestObject) (CreateProductResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	b := req.Body
	if b.Name == "" || b.GlCode == "" || b.PriceCents < 0 {
		return CreateProduct400Response{}, nil
	}
	active := true
	if b.Active != nil {
		active = *b.Active
	}
	p, err := s.billing.Create(ctx, tid, billing.CreateInput{
		Name: b.Name, Description: strOrEmpty(b.Description), GLCode: b.GlCode, PriceCents: b.PriceCents, Active: active,
	})
	if err != nil {
		return nil, err
	}
	return CreateProduct200JSONResponse(productToAPI(p)), nil
}

func (s *Server) UpdateProduct(ctx context.Context, req UpdateProductRequestObject) (UpdateProductResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	if req.Body.PriceCents != nil && *req.Body.PriceCents < 0 {
		return UpdateProduct400Response{}, nil
	}
	if err := s.billing.Update(ctx, tid, req.Id, billing.UpdateInput{
		Name: req.Body.Name, Description: req.Body.Description, GLCode: req.Body.GlCode, PriceCents: req.Body.PriceCents, Active: req.Body.Active,
	}); err != nil {
		return nil, err
	}
	return UpdateProduct204Response{}, nil
}

func (s *Server) DeleteProduct(ctx context.Context, req DeleteProductRequestObject) (DeleteProductResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if err := s.billing.Delete(ctx, tid, req.Id); err != nil {
		return nil, err
	}
	return DeleteProduct204Response{}, nil
}
