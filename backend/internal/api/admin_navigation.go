package api

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// This catalog validates preferences only. Routes still enforce their own permissions.
var adminNavigationLinks = map[string]bool{
	"section:work": true, "section:setup": true, "section:platform": true,
	"/admin/issue": true, "/admin/sell": true, "/admin/activity": true,
	"/admin/permits?tab=queue": true, "/admin/messages": true, "/admin/accounting": true,
	"/admin/users": true, "/admin/vessels": true, "/admin/harbor": true,
	"/admin/finances": true, "/admin/permit-types": true, "/admin/products": true,
	"/admin/inventory": true, "/admin/vessel-types": true, "/admin/profile-fields": true,
	"/admin/municipalities": true,
}

func (s *Server) SaveAdminNavigation(ctx context.Context, req SaveAdminNavigationRequestObject) (SaveAdminNavigationResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return SaveAdminNavigation401Response{}, nil
	}
	if !id.IsAdminHere() {
		return SaveAdminNavigation403Response{}, nil
	}
	field := "order"
	invalid := func() (SaveAdminNavigationResponseObject, error) {
		return SaveAdminNavigation400JSONResponse{Message: "Choose each known menu item at most once.", Field: &field}, nil
	}
	if req.Body == nil || req.Body.Order == nil || len(req.Body.Order) > len(adminNavigationLinks) {
		return invalid()
	}
	seen := map[string]bool{}
	for _, link := range req.Body.Order {
		if !adminNavigationLinks[link] || seen[link] {
			return invalid()
		}
		seen[link] = true
	}
	sections := 0
	for _, entry := range req.Body.Order {
		if strings.HasPrefix(entry, "section:") {
			sections++
		}
	}
	if sections > 0 && (sections != 3 || !strings.HasPrefix(req.Body.Order[0], "section:")) {
		return invalid()
	}
	order := append([]string{}, req.Body.Order...)
	detail, _ := json.Marshal(map[string]any{"order": order})
	tenant, atTenant := tenancy.FromContext(ctx)
	save := func(q *gen.Queries) error {
		changed, err := q.SetIdentityAdminNavigation(ctx, gen.SetIdentityAdminNavigationParams{ID: id.IdentityID, AdminNavigationOrder: order})
		if err != nil || changed == 0 {
			return err
		}
		actorID := pgtype.UUID{Bytes: id.MembershipID, Valid: id.IsTenantMember()}
		if !atTenant {
			return q.InsertPlatformAudit(ctx, gen.InsertPlatformAuditParams{
				ActorAdminID: pgtype.UUID{Bytes: id.IdentityID, Valid: true}, ActorEmail: id.Email,
				Action: "person.navigation_updated", Detail: detail,
			})
		}
		if err := q.InsertAdminAudit(ctx, gen.InsertAdminAuditParams{
			TenantID: tenant.ID, ActorUserID: actorID, ActorEmail: id.Email,
			Action: "person.navigation_updated", TargetUserID: actorID, Detail: detail,
		}); err != nil {
			return err
		}
		kind, mid, name := feed.Actor(id.Role, id.IsPlatformAdmin, id.MembershipID, id.DisplayName, id.Email)
		return feed.Record(ctx, q, tenant.ID, feed.Event{
			Kind: "person.navigation_updated", ActorKind: kind, ActorUserID: mid, ActorName: name,
			SubjectUserID: mid, SubjectName: name, Summary: name + " updated their admin menu order",
			Detail: map[string]any{"order": order},
		})
	}
	var err error
	if atTenant {
		err = s.store.WithTenantTx(ctx, tenant.ID, save)
	} else {
		err = s.store.WithTx(ctx, save)
	}
	if err != nil {
		return nil, err
	}
	return SaveAdminNavigation200JSONResponse{Order: order}, nil
}
