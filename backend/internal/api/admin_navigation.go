package api

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// This catalog validates preferences only. Routes still enforce their own permissions.
var adminNavigationLinks = map[string]bool{
	"section:work": true, "section:cargo": true, "section:setup": true, "section:platform": true, "section:compliance": true,
	"section:tracker": true,
	"/admin/issue": true, "/admin/sell": true, "/admin/activity": true,
	"/admin/permits?tab=queue": true, "/admin/messages": true, "/admin/accounting": true,
	"/admin/users": true, "/admin/vessels": true, "/admin/harbor": true,
	"/admin/finances": true, "/admin/permit-types": true, "/admin/products": true,
	"/admin/inventory": true, "/admin/vessel-types": true, "/admin/profile-fields": true,
	"/admin/municipalities": true, "/admin/platform/people": true,
	"/admin/compliance": true, "/admin/compliance/program": true, "/admin/compliance/evidence": true,
	"/admin/compliance/providers": true, "/admin/compliance/devices": true,
	"/admin/compliance/training": true, "/admin/compliance/offboarding": true, "/admin/compliance/incidents": true,
	"/admin/compliance/monitoring": true,
	"/admin/tracker": true,
}

func (s *Server) SaveAdminNavigation(ctx context.Context, req SaveAdminNavigationRequestObject) (SaveAdminNavigationResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return SaveAdminNavigation401Response{}, nil
	}
	// The route is shared with the console. A town needs an admin grant there. The root menu
	// of a super user is saved at the root only.
	_, atTown := tenancy.FromContext(ctx)
	if !id.IsAdminHere() && (atTown || !id.IsPlatformAdmin) {
		return SaveAdminNavigation403Response{}, nil
	}
	field := "order"
	invalid := func() (SaveAdminNavigationResponseObject, error) {
		return SaveAdminNavigation400JSONResponse{Message: "Choose each known menu item at most once.", Field: &field}, nil
	}
	if req.Body == nil || req.Body.Order == nil || len(req.Body.Order) > 4096 {
		return invalid()
	}
	order := append([]string{}, req.Body.Order...)
	detail, _ := json.Marshal(map[string]any{"order": order})
	tenant, atTenant := tenancy.FromContext(ctx)
	valid := false
	save := func(q *gen.Queries) error {
		// Read the persisted identity inside the save transaction. Foreign tree entries
		// may only be retained, never introduced from a different municipality.
		previous, err := q.GetIdentityByID(ctx, id.IdentityID)
		if err != nil {
			return err
		}
		var roots []uuid.UUID
		municipality := ""
		if atTenant {
			municipality = tenant.Slug
			roots, err = q.ListInventoryRootIDs(ctx)
			if err != nil {
				return err
			}
		}
		if !validAdminNavigation(order, previous.AdminNavigationOrder, municipality, roots) {
			return nil
		}
		valid = true

		changed, err := q.SetIdentityAdminNavigation(ctx, gen.SetIdentityAdminNavigationParams{ID: id.IdentityID, AdminNavigationOrder: order})
		if err != nil || changed == 0 {
			return err
		}
		actorID := pgtype.UUID{Bytes: id.MembershipID, Valid: id.HasTownRecord()}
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
		kind, mid, name := feed.Actor(id.Role, id.MembershipID, id.DisplayName, id.Email)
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
	if !valid {
		return invalid()
	}
	return SaveAdminNavigation200JSONResponse{Order: order}, nil
}

var inventoryNavigationPattern = regexp.MustCompile(`^inventory:[a-z0-9][a-z0-9-]*:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// A root's UUID, rather than its name or editable slug, identifies its placement.
// Other municipalities' saved entries remain opaque to this host. Its own stale roots
// cannot be saved. The inventory read uses the same tenant transaction and RLS.
func validAdminNavigation(order, previous []string, municipality string, roots []uuid.UUID) bool {
	if order == nil || len(order) > 4096 {
		return false
	}
	allowed := map[string]bool{}
	for _, root := range roots {
		allowed["inventory:"+municipality+":"+root.String()] = true
	}
	for _, entry := range previous {
		if inventoryNavigationPattern.MatchString(entry) && !strings.HasPrefix(entry, "inventory:"+municipality+":") {
			allowed[entry] = true
		}
	}
	seen := map[string]bool{}
	sections := 0
	for _, entry := range order {
		if len(entry) > 160 || seen[entry] || (!adminNavigationLinks[entry] && !allowed[entry]) {
			return false
		}
		seen[entry] = true
		if strings.HasPrefix(entry, "section:") {
			sections++
		}
	}
	if sections == 0 {
		return true
	}
	if !strings.HasPrefix(order[0], "section:") {
		return false
	}
	// Accept the older three-, four- and five-heading layouts; the fifth heading is Compliance
	// (#266), the sixth is Tracker (#301).
	return seen["section:work"] && seen["section:setup"] && seen["section:platform"] &&
		((sections == 3 && !seen["section:cargo"] && !seen["section:compliance"] && !seen["section:tracker"]) ||
			(sections == 4 && seen["section:cargo"] && !seen["section:compliance"] && !seen["section:tracker"]) ||
			(sections == 5 && seen["section:cargo"] && seen["section:compliance"] && !seen["section:tracker"]) ||
			(sections == 6 && seen["section:cargo"] && seen["section:compliance"] && seen["section:tracker"]))
}
