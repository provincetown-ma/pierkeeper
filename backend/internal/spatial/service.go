// Package spatial holds the harbor geospatial domain: the authoritative
// mooring-placement validation engine, the /map assembly, and admin CRUD.
package spatial

import (
	"context"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

type Service struct {
	store *db.Store
}

func NewService(store *db.Store) *Service { return &Service{store: store} }

// ValidationResult reports whether a candidate mooring point is placeable and, if
// not, machine-readable reason codes.
type ValidationResult struct {
	Valid   bool     `json:"valid"`
	Reasons []string `json:"reasons"`
}

// Validate runs the authoritative server-side placement check for the tenant: a point
// is valid iff inside the harbor boundary, outside every restricted area, and not
// within any existing mooring's reserved radius (meters). Runs under RLS.
func (s *Service) Validate(ctx context.Context, tenantID uuid.UUID, pointGeoJSON string) (ValidationResult, error) {
	res := ValidationResult{Reasons: []string{}}
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		row, e := q.ValidateMooringPoint(ctx, pointGeoJSON)
		if e != nil {
			return e
		}
		if !row.InsideBoundary {
			res.Reasons = append(res.Reasons, "outside_harbor")
		}
		if row.InRestricted {
			res.Reasons = append(res.Reasons, "in_restricted_area")
		}
		if row.TooClose {
			res.Reasons = append(res.Reasons, "too_close_to_mooring")
		}
		res.Valid = len(res.Reasons) == 0
		return nil
	})
	return res, err
}
