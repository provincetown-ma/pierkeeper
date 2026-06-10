package api

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/arelenglish/harbor_master/backend/internal/spatial"
)

// Survey display layers (eelgrass / mooring blocks): import a GeoJSON FeatureCollection,
// read it back, or remove it. JSON bodies → strict handlers. ErrBadKind → 400. Mounted under
// the RequireAdmin group (auth/CSRF enforced there).

// ImportSurveyLayer replaces the tenant's survey features of {kind} with the supplied
// FeatureCollection (CRS-safe ingest in the service), returning the inserted feature count.
func (s *Server) ImportSurveyLayer(ctx context.Context, req ImportSurveyLayerRequestObject) (ImportSurveyLayerResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return ImportSurveyLayer400Response{}, nil
	}
	if req.Body == nil {
		return ImportSurveyLayer400Response{}, nil
	}
	fc, err := json.Marshal(*req.Body)
	if err != nil {
		return ImportSurveyLayer400Response{}, nil
	}
	n, err := s.spatial.IngestSurveyLayer(ctx, tid, req.Kind, fc)
	if err != nil {
		if errors.Is(err, spatial.ErrBadKind) {
			return ImportSurveyLayer400Response{}, nil
		}
		return nil, err
	}
	return ImportSurveyLayer200JSONResponse(SurveyLayerResult{Kind: req.Kind, FeatureCount: n}), nil
}

// GetSurveyLayer returns the tenant's survey display layer of {kind} as a FeatureCollection.
func (s *Server) GetSurveyLayer(ctx context.Context, req GetSurveyLayerRequestObject) (GetSurveyLayerResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return GetSurveyLayer400Response{}, nil
	}
	fc, err := s.spatial.GetSurveyLayer(ctx, tid, req.Kind)
	if err != nil {
		if errors.Is(err, spatial.ErrBadKind) {
			return GetSurveyLayer400Response{}, nil
		}
		return nil, err
	}
	return GetSurveyLayer200JSONResponse(fc.AsMap()), nil
}

// DeleteSurveyLayer removes the tenant's survey display layer of {kind}.
func (s *Server) DeleteSurveyLayer(ctx context.Context, req DeleteSurveyLayerRequestObject) (DeleteSurveyLayerResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return DeleteSurveyLayer400Response{}, nil
	}
	if err := s.spatial.DeleteSurveyLayer(ctx, tid, req.Kind); err != nil {
		if errors.Is(err, spatial.ErrBadKind) {
			return DeleteSurveyLayer400Response{}, nil
		}
		return nil, err
	}
	return DeleteSurveyLayer204Response{}, nil
}
