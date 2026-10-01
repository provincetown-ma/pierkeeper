package auth

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// A role says what a membership is at a municipality. The catalog is code, like the
// permissions: add a role here (and to the users_role_check constraint) and the admin users
// page offers it. The stored key never changes; the label is what people read.

// Role describes one role for the admin who assigns it.
type Role struct {
	Key         string
	Label       string
	Description string
}

// Roles is the catalog, in display order.
var Roles = []Role{
	{Key: RoleUser, Label: "Member", Description: "A resident or boater. Applies for permits and manages their own account."},
	{Key: RoleAdmin, Label: "Admin", Description: "Works for the municipality. Opens the admin area and manages permits, people and money."},
}

// KnownRole reports whether key is in the catalog.
func KnownRole(key string) bool {
	return slices.ContainsFunc(Roles, func(r Role) bool { return r.Key == key })
}

var (
	// ErrUnknownRole: a key not in the catalog.
	ErrUnknownRole = errors.New("unknown role")
	// ErrOwnRole: an admin cannot change their own role (they could lock themselves out).
	ErrOwnRole = errors.New("you cannot change your own role")
	// ErrLastAdmin: the last active admin cannot stop being an admin.
	ErrLastAdmin = errors.New("the last admin cannot be removed")
)

// SetMemberRole changes a member's role at this tenant and writes the change to the admin
// audit log. A member who stops being an admin loses their permissions. The role is read on
// every request, so the change applies on the member's next request.
func (s *Service) SetMemberRole(ctx context.Context, tid uuid.UUID, actor *Identity, memberID uuid.UUID, role string) error {
	if !KnownRole(role) {
		return ErrUnknownRole
	}
	if actor.MembershipID != uuid.Nil && actor.MembershipID == memberID {
		return ErrOwnRole
	}
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		m, e := q.LockMemberForRole(ctx, memberID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrMemberNotFound
		}
		if e != nil {
			return e
		}
		if m.Role == role {
			return nil
		}
		if m.Role == RoleAdmin && m.Status == "active" {
			others, e := q.LockOtherActiveAdmins(ctx, memberID)
			if e != nil {
				return e
			}
			if len(others) == 0 {
				return ErrLastAdmin
			}
		}
		if e := q.SetMemberRole(ctx, gen.SetMemberRoleParams{Role: role, ID: memberID}); e != nil {
			return e
		}
		detail, _ := json.Marshal(map[string]string{"from": m.Role, "to": role})
		var actorID pgtype.UUID
		if actor.MembershipID != uuid.Nil {
			actorID = pgtype.UUID{Bytes: actor.MembershipID, Valid: true}
		}
		return q.InsertAdminAudit(ctx, gen.InsertAdminAuditParams{
			TenantID: tid, ActorUserID: actorID, ActorEmail: actor.Email, Action: "member.role",
			TargetUserID: pgtype.UUID{Bytes: memberID, Valid: true}, Detail: detail,
		})
	})
}
