package platform

import (
	"context"
	"errors"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/pgerr"
)

// The console links a municipality to its town on the map of New England. The towns are
// platform data (internal/towns), like tenants: plain pool, no WithTenantTx.

var (
	ErrTownNotFound   = errors.New("no town has that id")
	ErrTownTaken      = errors.New("another municipality is linked to that town")
	ErrInvalidWebsite = errors.New("the website is not an http or https address")
	ErrShortQuery     = errors.New("the search needs at least 2 characters")
	ErrInvalidGeoid   = errors.New("invalid town geoid")
	ErrTownLinked     = errors.New("a municipality is linked to that town")
)

var geoidRe = regexp.MustCompile(`^[0-9]{10}$`)

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// SearchTowns finds at most 20 towns whose "name state" contains the query, for example
// "provincetown" or "Provincetown, MA". Commas and repeated spaces do not count.
func (s *Service) SearchTowns(ctx context.Context, query string) ([]gen.SearchTownsRow, error) {
	q := strings.Join(strings.Fields(strings.ReplaceAll(query, ",", " ")), " ")
	if utf8.RuneCountInString(q) < 2 {
		return nil, ErrShortQuery
	}
	if r := []rune(q); len(r) > 100 {
		q = string(r[:100])
	}
	return s.store.Queries().SearchTowns(ctx, likeEscaper.Replace(q))
}

// Town returns one town and the slug of the municipality that links it, if one does.
func (s *Service) Town(ctx context.Context, geoid string) (gen.GetTownRow, error) {
	t, err := s.store.Queries().GetTown(ctx, geoid)
	if errors.Is(err, pgx.ErrNoRows) {
		return gen.GetTownRow{}, ErrTownNotFound
	}
	return t, err
}

// TownParams is a change to a municipality's town.
type TownParams struct {
	// TownGeoid is the Census id of the town. Nil or empty removes the link.
	TownGeoid *string
	// Website is the town's own site, stored on the town. Nil keeps it; "" clears it. The
	// service ignores it when TownGeoid is nil or empty.
	Website *string
}

// SetTown links a municipality to its town on the map, or removes the link, and sets the
// town's website. One town has at most one municipality. Audited: tenant.town or
// tenant.town.remove. The detail names the previous town when the link removes or replaces
// one (previousTownGeoid).
func (s *Service) SetTown(ctx context.Context, actor Actor, id uuid.UUID, p TownParams) (gen.Tenant, error) {
	var geoid *string
	if p.TownGeoid != nil {
		if g := strings.TrimSpace(*p.TownGeoid); g != "" {
			if !geoidRe.MatchString(g) {
				return gen.Tenant{}, ErrTownNotFound
			}
			geoid = &g
		}
	}
	setWebsite := geoid != nil && p.Website != nil
	var website *string
	if setWebsite {
		w, err := normalizeWebsite(*p.Website)
		if err != nil {
			return gen.Tenant{}, err
		}
		website = w
	}

	var out gen.Tenant
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		t, err := q.GetTenantByID(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		action := "tenant.town.remove"
		detail := map[string]any{"townGeoid": geoid}
		// A removal, or a link that replaces another, records the town it leaves.
		if t.TownGeoid != nil && (geoid == nil || *geoid != *t.TownGeoid) {
			detail["previousTownGeoid"] = *t.TownGeoid
		}
		if geoid != nil {
			town, err := q.GetTown(ctx, *geoid)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrTownNotFound
			}
			if err != nil {
				return err
			}
			if town.MunicipalitySlug != nil && *town.MunicipalitySlug != t.Slug {
				return ErrTownTaken
			}
			action = "tenant.town"
			detail["town"] = town.Name + ", " + town.State
		}
		if err := q.SetTenantTown(ctx, gen.SetTenantTownParams{ID: id, TownGeoid: geoid}); err != nil {
			return err
		}
		if geoid != nil {
			if err := q.SetTownHidden(ctx, gen.SetTownHiddenParams{Geoid: *geoid, Hidden: false}); err != nil {
				return err
			}
		}
		if setWebsite {
			if err := q.SetTownWebsite(ctx, gen.SetTownWebsiteParams{Geoid: *geoid, Website: website}); err != nil {
				return err
			}
			detail["website"] = website
		}
		if out, err = q.GetTenantByID(ctx, id); err != nil {
			return err
		}
		return audit(ctx, q, actor, action, &id, detail)
	})
	if pgerr.IsUniqueViolation(err) {
		return gen.Tenant{}, ErrTownTaken // two consoles linked the same town at the same time
	}
	if err != nil {
		return gen.Tenant{}, err
	}
	return out, nil
}

// SetTownHidden hides or shows an unlinked town on the public New England map.
// Audited as town.hide or town.unhide when the state changes.
func (s *Service) SetTownHidden(ctx context.Context, actor Actor, geoid string, hidden bool) (gen.GetTownRow, error) {
	g := strings.TrimSpace(geoid)
	if !geoidRe.MatchString(g) {
		return gen.GetTownRow{}, ErrInvalidGeoid
	}
	var out gen.GetTownRow
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		town, err := q.GetTown(ctx, g)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrTownNotFound
		}
		if err != nil {
			return err
		}
		if hidden && town.MunicipalitySlug != nil {
			return ErrTownLinked
		}
		if town.Hidden != hidden {
			if err := q.SetTownHidden(ctx, gen.SetTownHiddenParams{Geoid: g, Hidden: hidden}); err != nil {
				return err
			}
			action := "town.unhide"
			if hidden {
				action = "town.hide"
			}
			if err := audit(ctx, q, actor, action, nil, map[string]any{
				"townGeoid": g,
				"town":      town.Name + ", " + town.State,
				"hidden":    hidden,
			}); err != nil {
				return err
			}
		}
		out, err = q.GetTown(ctx, g)
		return err
	})
	if err != nil {
		return gen.GetTownRow{}, err
	}
	return out, nil
}

// normalizeWebsite trims a website. "" means no website (nil). Any other value must be an
// http or https address with a host, at most 300 characters.
func normalizeWebsite(raw string) (*string, error) {
	w := strings.TrimSpace(raw)
	if w == "" {
		return nil, nil
	}
	u, err := url.Parse(w)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || len(w) > 300 {
		return nil, ErrInvalidWebsite
	}
	return &w, nil
}
