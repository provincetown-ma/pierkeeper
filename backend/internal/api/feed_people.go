package api

import (
	"context"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// The live activity feed for sign-in and account claims. These have no transaction for the
// request's municipality (the credential is global), so they use RecordNow (best-effort,
// logged). Only at a tenant host: a sign-in at the apex has no municipality to show it to.

// recordSignIn writes person.signed_in (minor). An identity with no membership here is
// recorded with no member id and its name.
func (s *Server) recordSignIn(ctx context.Context, id *auth.Identity, how string) {
	t, ok := tenancy.FromContext(ctx)
	if !ok || id == nil {
		return
	}
	kind, mid, name := feed.Actor(id.Role, id.IsPlatformAdmin, id.MembershipID, id.DisplayName, id.Email)
	e := feed.Event{
		Kind: "person.signed_in", ActorKind: kind, ActorUserID: mid, ActorName: name,
		SubjectUserID: mid, SubjectName: name, Summary: name + " signed in" + how,
		Detail: map[string]any{"email": id.Email},
	}
	if s.sessions.GetString(ctx, auth.TestLoginGrantKey) != "" {
		e.Detail["method"] = "test_login"
	}
	if mid != nil {
		e.Link = "/admin/users/" + mid.String()
	}
	s.feed.RecordNow(ctx, t.ID, e)
}

// recordClaimed writes person.claimed: the person set the first password of an account that
// was made for them.
func (s *Server) recordClaimed(ctx context.Context, identityID uuid.UUID) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return
	}
	id := s.auth.Resolve(ctx, identityID)
	if id == nil {
		return
	}
	_, mid, name := feed.Actor(id.Role, false, id.MembershipID, id.DisplayName, id.Email)
	e := feed.Event{
		Kind: "person.claimed", ActorKind: feed.ActorResident, ActorUserID: mid, ActorName: name,
		SubjectUserID: mid, SubjectName: name, Summary: name + " set a password and claimed their account",
	}
	if id.Role == auth.RoleAdmin {
		e.ActorKind = feed.ActorStaff
	}
	if mid != nil {
		e.Link = "/admin/users/" + mid.String()
	}
	s.feed.RecordNow(ctx, t.ID, e)
}

// recordPersonal writes a feed row for a person's own global record (a vessel, an insurance
// policy, a document). The record is global (or written in the vessel's origin municipality),
// so the row goes to the REQUEST's municipality through RecordNow, after the write succeeded
// (best-effort). The person did it on this municipality's site, so its harbormaster may see it.
// what is the rest of the sentence after the actor's name ("added the vessel Sea Breeze").
func (s *Server) recordPersonal(ctx context.Context, kind string, vesselID *uuid.UUID, vesselName, what string, detail map[string]any) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return
	}
	a, ok := feed.ActorFrom(ctx)
	if !ok {
		return
	}
	name := feed.Or(a.Name, "A resident")
	e := feed.Event{
		Kind: kind, ActorKind: a.Kind, ActorUserID: a.ID, ActorName: name,
		SubjectUserID: a.ID, SubjectName: name, VesselID: vesselID, VesselName: vesselName,
		Summary: name + " " + what, Detail: detail,
	}
	if a.ID != nil {
		e.Link = "/admin/users/" + a.ID.String()
	}
	s.feed.RecordNow(ctx, t.ID, e)
}
