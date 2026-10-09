package spatial

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// ErrBadKind is returned when a survey-layer kind is not one of the supported display layers.
var ErrBadKind = errors.New("bad survey layer kind")

// validSurveyKinds are the supported display-only survey vector layers.
func validSurveyKind(kind string) bool {
	return kind == "eelgrass" || kind == "mooring_block"
}

// IngestSurveyLayer replaces the tenant's survey features of a given kind with the features in
// the supplied GeoJSON FeatureCollection (display-only — NOT a placement gate). The ingest is
// CRS-safe: a feature whose geometry carries a native CRS (e.g. EPSG:6348 UTM) is reprojected to
// 4326 by the InsertSurveyFeature query rather than relabeled. Empty FC ⇒ just the delete
// (count 0). Returns the number of features inserted. Runs in one tenant tx (RLS).
func (s *Service) IngestSurveyLayer(ctx context.Context, tenantID uuid.UUID, kind string, featureCollection json.RawMessage) (int, error) {
	if !validSurveyKind(kind) {
		return 0, ErrBadKind
	}
	var fc struct {
		Features []struct {
			Geometry   json.RawMessage `json:"geometry"`
			Properties json.RawMessage `json:"properties"`
		} `json:"features"`
	}
	if err := json.Unmarshal(featureCollection, &fc); err != nil {
		return 0, ErrBadKind
	}
	count := 0
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if e := q.DeleteSurveyFeaturesByKind(ctx, gen.DeleteSurveyFeaturesByKindParams{TenantID: tenantID, Kind: kind}); e != nil {
			return e
		}
		for _, f := range fc.Features {
			if len(f.Geometry) == 0 {
				continue
			}
			props := []byte("{}")
			if len(f.Properties) > 0 && string(f.Properties) != "null" {
				props = f.Properties
			}
			if e := q.InsertSurveyFeature(ctx, gen.InsertSurveyFeatureParams{
				TenantID: tenantID, Kind: kind, Geom: string(f.Geometry), Properties: props,
			}); e != nil {
				return e
			}
			count++
		}
		return recordSurvey(ctx, q, tenantID, fmt.Sprintf("imported the %s layer (%d features)", surveyKindLabel(kind), count),
			map[string]any{"survey": kind, "features": count})
	})
	if err != nil {
		return 0, err
	}
	return count, nil
}

// GetSurveyLayer returns the tenant's survey features of a given kind as a FeatureCollection.
func (s *Service) GetSurveyLayer(ctx context.Context, tenantID uuid.UUID, kind string) (FeatureCollection, error) {
	if !validSurveyKind(kind) {
		return newFC(), ErrBadKind
	}
	out := newFC()
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		rows, e := q.ListSurveyFeaturesByKind(ctx, kind)
		if e != nil {
			return e
		}
		for _, r := range rows {
			props := decodeProps(r.Properties)
			props["id"] = r.ID.String()
			out.Features = append(out.Features, feat(r.GeomJson, props))
		}
		return nil
	})
	return out, err
}

// DeleteSurveyLayer removes all of the tenant's survey features of a given kind.
func (s *Service) DeleteSurveyLayer(ctx context.Context, tenantID uuid.UUID, kind string) error {
	if !validSurveyKind(kind) {
		return ErrBadKind
	}
	return s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if e := q.DeleteSurveyFeaturesByKind(ctx, gen.DeleteSurveyFeaturesByKindParams{TenantID: tenantID, Kind: kind}); e != nil {
			return e
		}
		return recordSurvey(ctx, q, tenantID, "removed the "+surveyKindLabel(kind)+" layer", map[string]any{"survey": kind})
	})
}

// decodeProps unmarshals a jsonb properties blob into a map; an empty/invalid blob yields {}.
func decodeProps(b []byte) map[string]any {
	m := map[string]any{}
	if len(b) == 0 {
		return m
	}
	_ = json.Unmarshal(b, &m)
	if m == nil {
		m = map[string]any{}
	}
	return m
}

// surveyKindLabel names a survey layer kind for people ("eelgrass", "mooring blocks").
func surveyKindLabel(kind string) string {
	if kind == "mooring_block" {
		return "mooring blocks"
	}
	return kind
}
