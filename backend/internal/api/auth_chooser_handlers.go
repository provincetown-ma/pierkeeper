package api

import (
	"context"
	"net/http"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

// GetMemberships returns the authenticated identity's navigable municipality memberships (plus
// the identity header + super-admin flag) for the apex chooser. Self-checks IdentityFrom (it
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
		ms = append(ms, Membership{TenantId: r.TenantID, Slug: r.Slug, Name: r.Name, Role: r.Role, Host: ""}) // TODO(task 9): the contract loses host.
	}
	out := MembershipList{Municipalities: ms, IsPlatformAdmin: id.IsPlatformAdmin}
	out.Identity.DisplayName = id.DisplayName
	out.Identity.Email = id.Email
	return GetMemberships200JSONResponse(out), nil
}

// CreateHandoff refuses every request. One host has one session, so no handoff is necessary.
// TODO(task 9): the handoff is gone; the contract loses this operation.
func (s *Server) CreateHandoff(ctx context.Context, req CreateHandoffRequestObject) (CreateHandoffResponseObject, error) {
	if _, ok := auth.IdentityFrom(ctx); !ok {
		return CreateHandoff401Response{}, nil
	}
	return CreateHandoff400Response{}, nil
}

// ListKnownMunicipalities is the public directory for the chooser's empty state.
func (s *Server) ListKnownMunicipalities(ctx context.Context, _ ListKnownMunicipalitiesRequestObject) (ListKnownMunicipalitiesResponseObject, error) {
	rows, err := s.auth.ListKnownMunicipalities(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]KnownMunicipality, 0, len(rows))
	for _, r := range rows {
		out = append(out, KnownMunicipality{Name: r.Name, Host: r.Slug}) // TODO(task 9): the contract renames host to slug.
	}
	return ListKnownMunicipalities200JSONResponse(out), nil
}

// handleAuthAccept sends every request to the sign-in page. The handoff tokens table is gone.
// TODO(task 9): the handoff is gone; delete this route.
func (s *Server) handleAuthAccept(w http.ResponseWriter, r *http.Request) {
	http.Redirect(w, r, "/login?handoff=invalid", http.StatusFound)
}
