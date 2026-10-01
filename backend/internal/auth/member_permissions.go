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

var (
	// ErrUnknownPermission: a key not in the catalog.
	ErrUnknownPermission = errors.New("unknown permission")
	// ErrNotAdminMember: permissions belong to admin memberships only.
	ErrNotAdminMember = errors.New("only an admin can hold a permission")
	// ErrPermissionDenied: the actor may only grant or remove a permission they hold.
	ErrPermissionDenied = errors.New("you can only grant or remove a permission you hold")
	// ErrMemberNotFound: no such member at this municipality.
	ErrMemberNotFound = errors.New("member not found")
)

// MemberPermissions returns the role and the granted permissions of a member at this tenant.
func (s *Service) MemberPermissions(ctx context.Context, tid, memberID uuid.UUID) (string, []string, error) {
	var role string
	var perms []string
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		m, e := q.GetMemberPermissions(ctx, memberID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrMemberNotFound
		}
		if e != nil {
			return e
		}
		role, perms = m.Role, m.Permissions
		return nil
	})
	if perms == nil {
		perms = []string{}
	}
	return role, perms, err
}

// SetMemberPermissions replaces an admin member's permissions. The actor may add or remove
// only permissions they hold themselves, so a permission spreads only from someone trusted
// with it. The change is written to the admin audit log.
func (s *Service) SetMemberPermissions(ctx context.Context, tid uuid.UUID, actor *Identity, memberID uuid.UUID, want []string) ([]string, error) {
	next := []string{}
	for _, p := range want {
		if !KnownPermission(p) {
			return nil, ErrUnknownPermission
		}
		if !slices.Contains(next, p) {
			next = append(next, p)
		}
	}
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		m, e := q.GetMemberPermissions(ctx, memberID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrMemberNotFound
		}
		if e != nil {
			return e
		}
		if m.Role != RoleAdmin {
			return ErrNotAdminMember
		}
		var added, removed []string
		for _, p := range next {
			if !slices.Contains(m.Permissions, p) {
				added = append(added, p)
			}
		}
		for _, p := range m.Permissions {
			if !slices.Contains(next, p) {
				removed = append(removed, p)
			}
		}
		for _, p := range append(slices.Clone(added), removed...) {
			if !actor.Can(p) {
				return ErrPermissionDenied
			}
		}
		if len(added)+len(removed) == 0 {
			return nil
		}
		if _, e := q.SetMemberPermissions(ctx, gen.SetMemberPermissionsParams{Permissions: next, ID: memberID}); e != nil {
			return e
		}
		detail, _ := json.Marshal(map[string]any{"added": added, "removed": removed, "permissions": next})
		var actorID pgtype.UUID
		if actor.MembershipID != uuid.Nil {
			actorID = pgtype.UUID{Bytes: actor.MembershipID, Valid: true}
		}
		return q.InsertAdminAudit(ctx, gen.InsertAdminAuditParams{
			TenantID: tid, ActorUserID: actorID, ActorEmail: actor.Email, Action: "member.permissions",
			TargetUserID: pgtype.UUID{Bytes: memberID, Valid: true}, Detail: detail,
		})
	})
	if err != nil {
		return nil, err
	}
	return next, nil
}

// GrantAllPermissions gives an admin member every permission in the catalog. Used when a
// platform super-admin creates a municipality's admin: that first admin must be able to do
// everything, and to pass each permission on.
func (s *Service) GrantAllPermissions(ctx context.Context, tid uuid.UUID, actor *Identity, memberID uuid.UUID) error {
	all := make([]string, 0, len(Permissions))
	for _, p := range Permissions {
		all = append(all, p.Key)
	}
	_, err := s.SetMemberPermissions(ctx, tid, actor, memberID, all)
	return err
}
