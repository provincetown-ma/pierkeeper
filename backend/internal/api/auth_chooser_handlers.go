package api

import (
	"context"
	"net/http"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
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
		ms = append(ms, Membership{TenantId: r.TenantID, Slug: r.Slug, Name: r.Name, Role: r.Role, Host: r.Host})
	}
	out := MembershipList{Municipalities: ms, IsPlatformAdmin: id.IsPlatformAdmin}
	out.Identity.DisplayName = id.DisplayName
	out.Identity.Email = id.Email
	return GetMemberships200JSONResponse(out), nil
}

// CreateHandoff mints a one-time, tenant-bound handoff token for a tenant the identity belongs
// to, returning the target host + token. The SPA redirects to https://{host}/auth/accept?token=…
func (s *Server) CreateHandoff(ctx context.Context, req CreateHandoffRequestObject) (CreateHandoffResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return CreateHandoff401Response{}, nil
	}
	if req.Body == nil {
		return CreateHandoff400Response{}, nil
	}
	raw, err := s.auth.MintHandoff(ctx, id.IdentityID, req.Body.TenantId)
	if err != nil {
		// No membership at that tenant (or bad id) → 400, no enumeration.
		return CreateHandoff400Response{}, nil
	}
	host, err := s.auth.TenantHost(ctx, req.Body.TenantId)
	if err != nil {
		return CreateHandoff400Response{}, nil
	}
	return CreateHandoff200JSONResponse(HandoffResponse{Host: host, Token: raw}), nil
}

// ListKnownMunicipalities is the public directory for the chooser's empty state.
func (s *Server) ListKnownMunicipalities(ctx context.Context, _ ListKnownMunicipalitiesRequestObject) (ListKnownMunicipalitiesResponseObject, error) {
	rows, err := s.auth.ListKnownMunicipalities(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]KnownMunicipality, 0, len(rows))
	for _, r := range rows {
		out = append(out, KnownMunicipality{Name: r.Name, Host: r.Host})
	}
	return ListKnownMunicipalities200JSONResponse(out), nil
}

// handleAuthAccept consumes a handoff token at the TARGET tenant host, mints a fresh host-scoped
// session for the identity, and redirects to "/". Hand-mounted (a redirect, not in the spec).
// Cookies are host-scoped, so the new session cookie is set for this host only.
func (s *Server) handleAuthAccept(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	tenant, ok := tenancy.FromContext(ctx)
	if !ok {
		http.Redirect(w, r, "/", http.StatusFound) // apex: nothing to accept
		return
	}
	token := r.URL.Query().Get("token")
	identityID, err := s.auth.ConsumeHandoff(ctx, token, tenant.ID)
	if err != nil {
		http.Redirect(w, r, "/login?handoff=invalid", http.StatusFound)
		return
	}
	s.startSession(ctx, identityID) // mints a session under THIS host's cookie
	s.recordSignIn(ctx, s.auth.Resolve(ctx, identityID), " from the municipality chooser")
	http.Redirect(w, r, "/", http.StatusFound)
}
