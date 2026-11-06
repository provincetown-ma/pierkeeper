package api

import (
	"context"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

// GetMemberships returns the authenticated identity's navigable municipality memberships (plus
// the identity header + super-admin flag) for the root chooser. Self-checks IdentityFrom (it
// lives in the open /auth/* group); the router already ran auth.LoadIdentity.
func (s *Server) GetMemberships(ctx context.Context, _ GetMembershipsRequestObject) (GetMembershipsResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return GetMemberships401Response{}, nil
	}
	rows, err := s.auth.ListMemberships(ctx, id.IdentityID)
	if err != nil {
		return nil, err
	}
	ms := make([]Membership, 0, len(rows))
	for _, r := range rows {
		ms = append(ms, Membership{TenantId: r.TenantID, Slug: r.Slug, Name: r.Name, Role: r.Role, HasActivity: r.HasActivity})
	}
	out := MembershipList{Municipalities: ms, IsPlatformAdmin: id.IsPlatformAdmin}
	out.Identity.DisplayName = id.DisplayName
	out.Identity.Email = id.Email
	return GetMemberships200JSONResponse(out), nil
}

// ListKnownMunicipalities is the public directory for the chooser's empty state.
func (s *Server) ListKnownMunicipalities(ctx context.Context, _ ListKnownMunicipalitiesRequestObject) (ListKnownMunicipalitiesResponseObject, error) {
	rows, err := s.auth.ListKnownMunicipalities(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]KnownMunicipality, 0, len(rows))
	for _, r := range rows {
		out = append(out, KnownMunicipality{Name: r.Name, Slug: r.Slug})
	}
	return ListKnownMunicipalities200JSONResponse(out), nil
}
