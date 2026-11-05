package api

import (
	"context"
	"errors"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/platform"
)

// platformActor extracts the super-admin acting on a platform mutation. The route
// group is already guarded by auth.RequireSuperAdmin; this is defense-in-depth.
func platformActor(ctx context.Context) (platform.Actor, bool) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok || !id.IsPlatformAdmin {
		return platform.Actor{}, false
	}
	return platform.Actor{ID: id.IdentityID, Email: id.Email}, true
}

// buildDetail assembles a MunicipalityDetail (tenant + domains + admins). Admins live in
// the RLS-scoped users table, so they come from the auth service (WithTenantTx).
func (s *Server) buildDetail(ctx context.Context, t gen.Tenant) (MunicipalityDetail, error) {
	domains, err := s.platform.Domains(ctx, t.ID)
	if err != nil {
		return MunicipalityDetail{}, err
	}
	adminRows, err := s.auth.ListAdmins(ctx, t.ID)
	if err != nil {
		return MunicipalityDetail{}, err
	}
	ds := make([]TenantDomain, 0, len(domains))
	for _, d := range domains {
		ds = append(ds, TenantDomain{Id: d.ID, Hostname: d.Hostname, IsPrimary: d.IsPrimary})
	}
	admins := make([]AdminUser, 0, len(adminRows))
	for _, r := range adminRows {
		admins = append(admins, AdminUser{
			Id: r.ID, Email: r.Email, Role: r.Role, Status: r.Status,
			DisplayName: r.DisplayName, EmailVerified: r.EmailVerifiedAt.Valid,
		})
	}
	loc, err := s.platform.GetLocation(ctx, t.ID)
	if err != nil {
		return MunicipalityDetail{}, err
	}
	var location *Location
	if loc != nil {
		location = &Location{CenterLat: float32(loc.CenterLat), CenterLng: float32(loc.CenterLng), Zoom: float32(loc.Zoom)}
	}
	return MunicipalityDetail{
		Id: t.ID, Slug: t.Slug, Name: t.Name, PrimaryColor: t.PrimaryColor,
		LogoUrl: t.LogoUrl, Domains: ds, Admins: admins, Location: location, CreatedAt: t.CreatedAt.Time,
	}, nil
}

func (s *Server) ListTenants(ctx context.Context, _ ListTenantsRequestObject) (ListTenantsResponseObject, error) {
	if _, ok := platformActor(ctx); !ok {
		return ListTenants401Response{}, nil
	}
	rows, err := s.platform.List(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]Municipality, 0, len(rows))
	for _, r := range rows {
		out = append(out, Municipality{
			Id: r.ID, Slug: r.Slug, Name: r.Name, PrimaryColor: r.PrimaryColor,
			LogoUrl: r.LogoUrl, Domains: []string{}, CreatedAt: r.CreatedAt.Time, // TODO(task 9): the contract loses domains.
		})
	}
	return ListTenants200JSONResponse(out), nil
}

func (s *Server) CreateTenant(ctx context.Context, req CreateTenantRequestObject) (CreateTenantResponseObject, error) {
	actor, ok := platformActor(ctx)
	if !ok {
		return CreateTenant401Response{}, nil
	}
	if req.Body == nil {
		return CreateTenant400Response{}, nil
	}
	b := req.Body
	color := "#0ea5e9"
	if b.PrimaryColor != nil && *b.PrimaryColor != "" {
		color = *b.PrimaryColor
	}
	t, err := s.platform.Create(ctx, actor, platform.CreateParams{
		Slug: b.Slug, Name: b.Name, PrimaryColor: color, LogoURL: b.LogoUrl, Hostname: b.Hostname,
	})
	switch {
	case errors.Is(err, platform.ErrInvalidSlug), errors.Is(err, platform.ErrInvalidHostname):
		return CreateTenant400Response{}, nil
	case errors.Is(err, platform.ErrConflict):
		return CreateTenant409Response{}, nil
	case err != nil:
		return nil, err
	}
	if b.Location != nil {
		if err := s.platform.SetLocation(ctx, actor, t.ID, float64(b.Location.CenterLat), float64(b.Location.CenterLng), float64(b.Location.Zoom)); err != nil {
			return nil, err
		}
	}
	detail, err := s.buildDetail(ctx, t)
	if err != nil {
		return nil, err
	}
	return CreateTenant200JSONResponse(detail), nil
}

func (s *Server) GetTenantDetail(ctx context.Context, req GetTenantDetailRequestObject) (GetTenantDetailResponseObject, error) {
	if _, ok := platformActor(ctx); !ok {
		return GetTenantDetail401Response{}, nil
	}
	t, err := s.platform.Get(ctx, req.Id)
	if errors.Is(err, platform.ErrNotFound) {
		return GetTenantDetail404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	detail, err := s.buildDetail(ctx, t)
	if err != nil {
		return nil, err
	}
	return GetTenantDetail200JSONResponse(detail), nil
}

func (s *Server) GetTenantBySlug(ctx context.Context, req GetTenantBySlugRequestObject) (GetTenantBySlugResponseObject, error) {
	if _, ok := platformActor(ctx); !ok {
		return GetTenantBySlug401Response{}, nil
	}
	t, err := s.platform.GetBySlug(ctx, req.Slug)
	if errors.Is(err, platform.ErrNotFound) {
		return GetTenantBySlug404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	detail, err := s.buildDetail(ctx, t)
	if err != nil {
		return nil, err
	}
	return GetTenantBySlug200JSONResponse(detail), nil
}

func (s *Server) UpdateTenant(ctx context.Context, req UpdateTenantRequestObject) (UpdateTenantResponseObject, error) {
	actor, ok := platformActor(ctx)
	if !ok {
		return UpdateTenant401Response{}, nil
	}
	if req.Body == nil {
		return UpdateTenant400Response{}, nil
	}
	t, err := s.platform.Update(ctx, actor, req.Id, platform.UpdateParams{
		Name: req.Body.Name, PrimaryColor: req.Body.PrimaryColor, LogoURL: req.Body.LogoUrl,
	})
	if errors.Is(err, platform.ErrNotFound) {
		return UpdateTenant404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	detail, err := s.buildDetail(ctx, t)
	if err != nil {
		return nil, err
	}
	return UpdateTenant200JSONResponse(detail), nil
}

func (s *Server) AddTenantDomain(ctx context.Context, req AddTenantDomainRequestObject) (AddTenantDomainResponseObject, error) {
	actor, ok := platformActor(ctx)
	if !ok {
		return AddTenantDomain401Response{}, nil
	}
	if req.Body == nil {
		return AddTenantDomain400Response{}, nil
	}
	isPrimary := req.Body.IsPrimary != nil && *req.Body.IsPrimary
	d, err := s.platform.AddDomain(ctx, actor, req.Id, req.Body.Hostname, isPrimary)
	switch {
	case errors.Is(err, platform.ErrInvalidHostname):
		return AddTenantDomain400Response{}, nil
	case errors.Is(err, platform.ErrNotFound):
		return AddTenantDomain404Response{}, nil
	case errors.Is(err, platform.ErrConflict):
		return AddTenantDomain409Response{}, nil
	case err != nil:
		return nil, err
	}
	return AddTenantDomain200JSONResponse(TenantDomain{Id: d.ID, Hostname: d.Hostname, IsPrimary: d.IsPrimary}), nil
}

func (s *Server) SetTenantLocation(ctx context.Context, req SetTenantLocationRequestObject) (SetTenantLocationResponseObject, error) {
	actor, ok := platformActor(ctx)
	if !ok {
		return SetTenantLocation401Response{}, nil
	}
	if req.Body == nil {
		return SetTenantLocation400Response{}, nil
	}
	err := s.platform.SetLocation(ctx, actor, req.Id, float64(req.Body.CenterLat), float64(req.Body.CenterLng), float64(req.Body.Zoom))
	if errors.Is(err, platform.ErrNotFound) {
		return SetTenantLocation404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	return SetTenantLocation204Response{}, nil
}

func (s *Server) DeleteTenantDomain(ctx context.Context, req DeleteTenantDomainRequestObject) (DeleteTenantDomainResponseObject, error) {
	actor, ok := platformActor(ctx)
	if !ok {
		return DeleteTenantDomain401Response{}, nil
	}
	err := s.platform.DeleteDomain(ctx, actor, req.Id, req.DomainId)
	if errors.Is(err, platform.ErrNotFound) {
		return DeleteTenantDomain404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	return DeleteTenantDomain204Response{}, nil
}

func (s *Server) SetPrimaryTenantDomain(ctx context.Context, req SetPrimaryTenantDomainRequestObject) (SetPrimaryTenantDomainResponseObject, error) {
	actor, ok := platformActor(ctx)
	if !ok {
		return SetPrimaryTenantDomain401Response{}, nil
	}
	err := s.platform.SetPrimary(ctx, actor, req.Id, req.DomainId)
	if errors.Is(err, platform.ErrNotFound) {
		return SetPrimaryTenantDomain404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	return SetPrimaryTenantDomain204Response{}, nil
}
