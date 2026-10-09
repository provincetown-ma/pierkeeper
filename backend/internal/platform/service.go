// Package platform holds super-admin (platform-realm) operations that span tenants:
// the municipality lifecycle (tenants + their domains) and the platform audit trail.
// These tables are NOT tenant-scoped (no RLS), so everything runs on the plain pool /
// db.WithTx — never WithTenantTx. Per-tenant data (e.g. a municipality's admins) stays
// in the auth service, which scopes it with WithTenantTx.
package platform

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/permits"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
	"github.com/arelenglish/harbor_master/backend/internal/profile"
	"github.com/arelenglish/harbor_master/backend/internal/slug"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

var (
	ErrNotFound        = errors.New("not found")
	ErrConflict        = errors.New("slug or hostname already in use")
	ErrInvalidSlug     = errors.New("invalid slug")
	ErrInvalidHostname = errors.New("invalid hostname")
)

// hostname: DNS labels joined by dots (allows e.g. provincetown.localhost, harbor.app,
// web-production-x.up.railway.app, and single-label hosts like localhost).
var hostnameRe = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$`)

// Actor is the super-admin performing a mutation (recorded in the audit trail).
type Actor struct {
	ID    uuid.UUID
	Email string
}

type Service struct {
	store   *db.Store
	permits *permits.Service
	vessels *vessels.Service
	profile *profile.Service
}

func NewService(store *db.Store, permitsSvc *permits.Service, vesselsSvc *vessels.Service, profileSvc *profile.Service) *Service {
	return &Service{store: store, permits: permitsSvc, vessels: vesselsSvc, profile: profileSvc}
}

func (s *Service) List(ctx context.Context) ([]gen.ListTenantsRow, error) {
	return s.store.Queries().ListTenants(ctx)
}

func (s *Service) Get(ctx context.Context, id uuid.UUID) (gen.Tenant, error) {
	t, err := s.store.Queries().GetTenantByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return gen.Tenant{}, ErrNotFound
	}
	return t, err
}

// GetBySlug resolves a municipality by its (immutable) slug — used for slug-based
// console URLs. Reuses the existing slug→id lookup, then loads the full row.
func (s *Service) GetBySlug(ctx context.Context, slug string) (gen.Tenant, error) {
	row, err := s.store.Queries().GetTenantBySlug(ctx, slug)
	if errors.Is(err, pgx.ErrNoRows) {
		return gen.Tenant{}, ErrNotFound
	}
	if err != nil {
		return gen.Tenant{}, err
	}
	return s.Get(ctx, row.ID)
}

func (s *Service) Domains(ctx context.Context, tenantID uuid.UUID) ([]gen.TenantDomain, error) {
	return s.store.Queries().ListTenantDomains(ctx, tenantID)
}

// LocationData is a municipality's harbor map start view (center + zoom).
type LocationData struct {
	CenterLat, CenterLng, Zoom float64
}

// GetLocation returns the municipality's start view, or nil if no center is set yet.
// harbor_settings is RLS-scoped, so this runs inside WithTenantTx for that tenant.
func (s *Service) GetLocation(ctx context.Context, tenantID uuid.UUID) (*LocationData, error) {
	var out *LocationData
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		row, e := q.GetHarborSettings(ctx, tenantID)
		if errors.Is(e, pgx.ErrNoRows) {
			return nil
		}
		if e != nil {
			return e
		}
		if row.CenterLng != nil && row.CenterLat != nil {
			out = &LocationData{CenterLat: *row.CenterLat, CenterLng: *row.CenterLng, Zoom: row.DefaultZoom}
		}
		return nil
	})
	return out, err
}

// SetLocation sets a municipality's harbor start view (center + zoom), preserving any
// existing reserved-radius / ownership-visibility settings (or seeding defaults).
func (s *Service) SetLocation(ctx context.Context, actor Actor, tenantID uuid.UUID, lat, lng, zoom float64) error {
	if _, err := s.Get(ctx, tenantID); err != nil {
		return err // ErrNotFound for an unknown municipality
	}
	return s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		radius, visibility := 15.0, "occupancy_only"
		// Defaults mirror the harbor_settings column defaults (swing allowance 5 m, depth
		// safety margin 0.5 m, depth unit ft) so a location-only update never zeroes a NOT NULL knob.
		allowance, margin := 5.0, 0.5
		depthUnit := "ft"
		if cur, e := q.GetHarborSettings(ctx, tenantID); e == nil {
			radius, visibility = cur.DefaultReservedRadiusM, cur.OwnershipVisibility
			allowance, margin = cur.MooringSwingAllowanceM, cur.DepthSafetyMarginM
			if cur.DepthUnit == "m" {
				depthUnit = "m"
			}
		} else if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		lngp, latp := lng, lat
		if e := q.UpsertHarborSettings(ctx, gen.UpsertHarborSettingsParams{
			TenantID: tenantID, DefaultReservedRadiusM: radius, OwnershipVisibility: visibility,
			CenterLng: &lngp, CenterLat: &latp, DefaultZoom: zoom,
			MooringSwingAllowanceM: allowance, DepthSafetyMarginM: margin, DepthUnit: depthUnit,
		}); e != nil {
			return e
		}
		return audit(ctx, q, actor, "tenant.location", &tenantID, map[string]any{"centerLat": lat, "centerLng": lng, "zoom": zoom})
	})
}

type CreateParams struct {
	Slug, Name, PrimaryColor string
	LogoURL                  *string
	Hostname                 *string // optional first hostname (set primary)
}

func (s *Service) Create(ctx context.Context, actor Actor, p CreateParams) (gen.Tenant, error) {
	sl := strings.ToLower(strings.TrimSpace(p.Slug))
	if !slug.Valid(sl) {
		return gen.Tenant{}, ErrInvalidSlug
	}
	var host string
	if p.Hostname != nil {
		host = strings.ToLower(strings.TrimSpace(*p.Hostname))
		if host != "" && !hostnameRe.MatchString(host) {
			return gen.Tenant{}, ErrInvalidHostname
		}
	}
	var out gen.Tenant
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		t, e := q.CreateTenant(ctx, gen.CreateTenantParams{
			Slug: sl, Name: strings.TrimSpace(p.Name), PrimaryColor: p.PrimaryColor, LogoUrl: p.LogoURL,
		})
		if e != nil {
			return e
		}
		out = t
		if host != "" {
			if _, e := q.AddTenantDomain(ctx, gen.AddTenantDomainParams{TenantID: t.ID, Hostname: host, IsPrimary: true}); e != nil {
				return e
			}
		}
		return audit(ctx, q, actor, "tenant.create", &t.ID, map[string]any{"slug": sl, "name": t.Name, "hostname": host})
	})
	if pgerr.IsUniqueViolation(err) {
		return gen.Tenant{}, ErrConflict
	}
	if err != nil {
		return gen.Tenant{}, err
	}
	// Seed the built-in Mooring permit type AFTER the tenant row is committed. WithTenantTx
	// (inside SeedMooringType) uses a separate pooled connection, so the FK
	// permit_types.tenant_id -> tenants(id) needs the tenant visible there. A seed failure
	// does NOT roll back tenant creation (separate tx); it's idempotent, so report and retry.
	if err := s.permits.SeedMooringType(ctx, out.ID); err != nil {
		return gen.Tenant{}, err
	}
	// Seed the built-in vessel types + their field schemas for the new tenant (same
	// post-commit rationale as SeedMooringType: a separate pooled connection needs the
	// tenant row visible; idempotent, so a failure can be retried). Additive — runs AFTER
	// the mooring-type seed, never replacing it.
	if err := s.vessels.SeedDefaults(ctx, out.ID); err != nil {
		return gen.Tenant{}, err
	}
	// Seed the built-in applicant profile-field schema (same post-commit rationale as the
	// mooring/vessel seeds: a separate pooled connection needs the tenant row visible;
	// idempotent, so a failure can be retried).
	if err := s.profile.SeedDefaults(ctx, out.ID); err != nil {
		return gen.Tenant{}, err
	}
	return out, nil
}

type UpdateParams struct {
	Name, PrimaryColor, LogoURL *string
}

func (s *Service) Update(ctx context.Context, actor Actor, id uuid.UUID, p UpdateParams) (gen.Tenant, error) {
	var out gen.Tenant
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		t, e := q.UpdateTenant(ctx, gen.UpdateTenantParams{ID: id, Name: p.Name, PrimaryColor: p.PrimaryColor, LogoUrl: p.LogoURL})
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if e != nil {
			return e
		}
		out = t
		return audit(ctx, q, actor, "tenant.update", &id, map[string]any{"name": p.Name, "primaryColor": p.PrimaryColor})
	})
	if err != nil {
		return gen.Tenant{}, err
	}
	return out, nil
}

func (s *Service) AddDomain(ctx context.Context, actor Actor, tenantID uuid.UUID, hostname string, isPrimary bool) (gen.TenantDomain, error) {
	host := strings.ToLower(strings.TrimSpace(hostname))
	if !hostnameRe.MatchString(host) {
		return gen.TenantDomain{}, ErrInvalidHostname
	}
	if _, err := s.Get(ctx, tenantID); err != nil {
		return gen.TenantDomain{}, err // ErrNotFound for an unknown municipality
	}
	var out gen.TenantDomain
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		if isPrimary {
			if e := q.ClearPrimaryDomains(ctx, tenantID); e != nil {
				return e
			}
		}
		d, e := q.AddTenantDomain(ctx, gen.AddTenantDomainParams{TenantID: tenantID, Hostname: host, IsPrimary: isPrimary})
		if e != nil {
			return e
		}
		out = d
		return audit(ctx, q, actor, "tenant.domain.add", &tenantID, map[string]any{"hostname": host, "isPrimary": isPrimary})
	})
	if pgerr.IsUniqueViolation(err) {
		return gen.TenantDomain{}, ErrConflict
	}
	if err != nil {
		return gen.TenantDomain{}, err
	}
	return out, nil
}

func (s *Service) DeleteDomain(ctx context.Context, actor Actor, tenantID, domainID uuid.UUID) error {
	return s.store.WithTx(ctx, func(q *gen.Queries) error {
		n, e := q.DeleteTenantDomain(ctx, gen.DeleteTenantDomainParams{ID: domainID, TenantID: tenantID})
		if e != nil {
			return e
		}
		if n == 0 {
			return ErrNotFound
		}
		return audit(ctx, q, actor, "tenant.domain.remove", &tenantID, map[string]any{"domainId": domainID})
	})
}

func (s *Service) SetPrimary(ctx context.Context, actor Actor, tenantID, domainID uuid.UUID) error {
	return s.store.WithTx(ctx, func(q *gen.Queries) error {
		if e := q.ClearPrimaryDomains(ctx, tenantID); e != nil {
			return e
		}
		n, e := q.SetPrimaryDomain(ctx, gen.SetPrimaryDomainParams{ID: domainID, TenantID: tenantID})
		if e != nil {
			return e
		}
		if n == 0 {
			return ErrNotFound
		}
		return audit(ctx, q, actor, "tenant.domain.primary", &tenantID, map[string]any{"domainId": domainID})
	})
}

func audit(ctx context.Context, q *gen.Queries, a Actor, action string, tenantID *uuid.UUID, detail map[string]any) error {
	b, err := json.Marshal(detail)
	if err != nil {
		return err
	}
	p := gen.InsertPlatformAuditParams{ActorEmail: a.Email, Action: action, Detail: b}
	if a.ID != uuid.Nil {
		p.ActorAdminID = pgtype.UUID{Bytes: a.ID, Valid: true}
	}
	if tenantID != nil {
		p.TenantID = pgtype.UUID{Bytes: *tenantID, Valid: true}
	}
	if err := q.InsertPlatformAudit(ctx, p); err != nil {
		return err
	}
	if tenantID == nil || action == "tenant.create" {
		return nil // a new municipality has no one to show it to yet
	}
	// The change goes in that municipality's feed too, in the same transaction. A platform
	// transaction has no tenant, so set it here (transaction-local) for the feed's RLS.
	if err := q.SetFeedTenant(ctx, tenantID.String()); err != nil {
		return err
	}
	return feed.RecordActing(ctx, q, *tenantID, feed.Event{
		Kind: "setup.municipality", Link: "/admin/harbor", Detail: map[string]any{"action": action, "detail": detail},
	}, func(actor string) string {
		if actor == feed.SystemName {
			actor = feed.Or(a.Email, "A platform admin")
		}
		return actor + " " + municipalitySentence(action, detail)
	})
}

// municipalitySentence is the rest of the sentence of a platform change to a municipality. Pure.
func municipalitySentence(action string, d map[string]any) string {
	switch action {
	case "tenant.update":
		return "changed the name or branding of the municipality"
	case "tenant.location":
		return "moved the start view of the harbor map"
	case "tenant.domain.add":
		if h, ok := d["hostname"].(string); ok {
			return "added the web address " + h
		}
		return "added a web address"
	case "tenant.domain.remove":
		return "removed a web address"
	case "tenant.domain.primary":
		return "changed the main web address"
	}
	return strings.ReplaceAll(action, ".", " ")
}
