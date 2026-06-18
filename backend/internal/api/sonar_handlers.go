package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	openapi_types "github.com/oapi-codegen/runtime/types"

	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// maxSonarUploadBytes caps an uploaded sonar GeoTIFF at 512 MB (parse + Content-Length guard).
// The HF Provincetown mosaic is ~351 MB at full-res; 512 MB leaves headroom. NOTE: the body is
// read into memory then shuttled to Postgres, so the server needs matching memory headroom on a
// large prod ingest (a documented operational caveat of the full-res upload choice).
const maxSonarUploadBytes = 512 << 20

// sonarSurveyToAPI maps the spatial DTO to the generated SonarSurvey response shape (extent
// string → GeoJSON object).
func sonarSurveyToAPI(ss spatial.SonarSurvey) SonarSurvey {
	out := SonarSurvey{
		Id:         openapi_types.UUID(ss.ID),
		Name:       ss.Name,
		SourceSrid: ss.SourceSrid,
		CreatedAt:  ss.CreatedAt,
	}
	if ss.ExtentGeoJSON != "" {
		var m map[string]interface{}
		if json.Unmarshal([]byte(ss.ExtentGeoJSON), &m) == nil {
			out.ExtentGeoJson = &m
		}
	}
	return out
}

// handleSonarSurveyUpload ingests a side-scan sonar RGB GeoTIFF as the tenant's sonar survey. A
// PLAIN chi handler (hand-mounted, NOT the generated strict handler) — same multipart pattern as
// handleDepthSurveyUpload. Mounted under RequireAdmin, so auth/CSRF are already enforced.
func (s *Server) handleSonarSurveyUpload(w http.ResponseWriter, r *http.Request) {
	tid, ok := adminTenant(r.Context())
	if !ok {
		http.Error(w, "no tenant", http.StatusNotFound)
		return
	}
	if r.ContentLength > maxSonarUploadBytes {
		http.Error(w, "file too large", http.StatusRequestEntityTooLarge)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxSonarUploadBytes)
	if err := r.ParseMultipartForm(maxSonarUploadBytes); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			http.Error(w, "file too large", http.StatusRequestEntityTooLarge)
			return
		}
		http.Error(w, "invalid multipart form", http.StatusBadRequest)
		return
	}

	file, _, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "missing file", http.StatusBadRequest)
		return
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil {
		http.Error(w, "could not read file", http.StatusBadRequest)
		return
	}

	ss, err := s.spatial.IngestSonarSurvey(r.Context(), tid, data, r.FormValue("name"))
	if err != nil {
		if errors.Is(err, spatial.ErrBadSurvey) {
			http.Error(w, "unusable raster: needs a projected/metric CRS", http.StatusBadRequest)
			return
		}
		http.Error(w, "ingest failed", http.StatusInternalServerError)
		return
	}

	// A new survey replaces the prior raster — drop any cached tiles.
	s.clearSonarTileCache(tid)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(sonarSurveyToAPI(ss))
}

// GetSonarSurvey (strict) returns the tenant's active sonar survey, or 404 when none.
func (s *Server) GetSonarSurvey(ctx context.Context, _ GetSonarSurveyRequestObject) (GetSonarSurveyResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return GetSonarSurvey404Response{}, nil
	}
	ss, exists, err := s.spatial.GetSonarSurvey(ctx, tid)
	if err != nil {
		return nil, err
	}
	if !exists {
		return GetSonarSurvey404Response{}, nil
	}
	return GetSonarSurvey200JSONResponse(sonarSurveyToAPI(ss)), nil
}

// DeleteSonarSurvey (strict) removes the tenant's sonar survey (cascades its raster tiles).
func (s *Server) DeleteSonarSurvey(ctx context.Context, _ DeleteSonarSurveyRequestObject) (DeleteSonarSurveyResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if err := s.spatial.DeleteSonarSurvey(ctx, tid); err != nil {
		return nil, err
	}
	s.clearSonarTileCache(tid)
	return DeleteSonarSurvey204Response{}, nil
}

// UploadSonarSurvey satisfies the generated StrictServerInterface, but is NOT mounted — the
// hand-mounted handleSonarSurveyUpload wins on POST /admin/sonar-survey (see router.go).
func (s *Server) UploadSonarSurvey(_ context.Context, _ UploadSonarSurveyRequestObject) (UploadSonarSurveyResponseObject, error) {
	return UploadSonarSurvey400Response{}, nil
}

// handleSonarTile serves one RGBA XYZ PNG tile for the resolved tenant's sonar survey. PUBLIC
// (tenant required) and hand-mounted (binary image/png) — the generated strict GetSonarTile is
// intentionally NOT mounted. Mirrors handleDepthTile: 404 when no tenant; 204 when the tile is
// outside coverage (or there is no survey); else 200 image/png with a 1-hour browser cache.
func (s *Server) handleSonarTile(w http.ResponseWriter, r *http.Request) {
	t, ok := tenancy.FromContext(r.Context())
	if !ok {
		http.Error(w, "no tenant", http.StatusNotFound)
		return
	}

	z, zok := atoiParam(chi.URLParam(r, "z"))
	x, xok := atoiParam(chi.URLParam(r, "x"))
	yRaw := strings.TrimSuffix(chi.URLParam(r, "y"), ".png")
	y, yok := atoiParam(yRaw)
	if !zok || !xok || !yok {
		http.Error(w, "bad tile coordinates", http.StatusBadRequest)
		return
	}

	key := tileKey(t.ID, "sonar", z, x, y)
	if cached, hit := s.tileCache.get(key); hit {
		writeTile(w, cached)
		return
	}

	png, hasContent, err := s.spatial.RenderSonarTile(r.Context(), t.ID, z, x, y)
	if err != nil {
		http.Error(w, "tile render failed", http.StatusInternalServerError)
		return
	}
	if !hasContent {
		s.tileCache.put(key, nil) // memoize the 204
		w.WriteHeader(http.StatusNoContent)
		return
	}
	s.tileCache.put(key, png)
	writeTile(w, png)
}

// GetSonarTile satisfies the generated StrictServerInterface but is NOT mounted — the hand-mounted
// handleSonarTile wins on GET /map/sonar-tiles/{z}/{x}/{y} (see router.go).
func (s *Server) GetSonarTile(_ context.Context, _ GetSonarTileRequestObject) (GetSonarTileResponseObject, error) {
	return GetSonarTile404Response{}, nil
}
