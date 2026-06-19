package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// tileCache is a tiny bounded in-memory cache of rendered tile PNGs, keyed by
// "tenantID|layer|z|x|y" (layer ∈ {"depth","sonar"} so the two raster layers coexist). It is
// CLEARED for a tenant whenever that tenant's depth OR sonar survey is ingested or deleted (so a
// new survey never serves stale tiles); within a survey's lifetime the rendered bytes are
// immutable, so a simple key without a survey version is correct. When the map exceeds maxEntries
// it is cleared wholesale (cheap, rare — tiles re-render lazily).
type tileCache struct {
	mu      sync.Mutex
	max     int
	entries map[string][]byte
}

func newTileCache(max int) *tileCache {
	return &tileCache{max: max, entries: make(map[string][]byte)}
}

func tileKey(tenantID uuid.UUID, layer string, z, x, y int) string {
	return tenantID.String() + "|" + layer + "|" + strconv.Itoa(z) + "|" + strconv.Itoa(x) + "|" + strconv.Itoa(y)
}

// get returns the cached bytes (and true) for a key. A cached empty (no-content) tile is
// stored as a non-nil zero-length slice so 204s are memoized too.
func (c *tileCache) get(key string) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	b, ok := c.entries[key]
	return b, ok
}

func (c *tileCache) put(key string, b []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= c.max {
		c.entries = make(map[string][]byte)
	}
	if b == nil {
		b = []byte{} // memoize "no content" as a non-nil empty slice
	}
	c.entries[key] = b
}

// clearTenant drops every cached tile for a tenant. Called when its depth survey changes.
func (c *tileCache) clearTenant(tenantID uuid.UUID) {
	prefix := tenantID.String() + "|"
	c.mu.Lock()
	defer c.mu.Unlock()
	for k := range c.entries {
		if strings.HasPrefix(k, prefix) {
			delete(c.entries, k)
		}
	}
}

// clearDepthTileCache drops a tenant's cached depth tiles; the upload/delete handlers call it
// after a successful survey mutation so the next request re-renders. (clearTenant drops ALL of the
// tenant's tiles regardless of layer — harmless, both layers re-render lazily.)
func (s *Server) clearDepthTileCache(tenantID uuid.UUID) {
	if s.tileCache != nil {
		s.tileCache.clearTenant(tenantID)
	}
}

// clearSonarTileCache drops a tenant's cached sonar tiles after a sonar-survey upload/delete.
func (s *Server) clearSonarTileCache(tenantID uuid.UUID) {
	if s.tileCache != nil {
		s.tileCache.clearTenant(tenantID)
	}
}

// ClearSonarTileCache is the exported hook the async ingest worker calls when a windowed sonar
// ingest finishes and the new survey is swapped in, so the next tile request renders fresh.
func (s *Server) ClearSonarTileCache(tenantID uuid.UUID) { s.clearSonarTileCache(tenantID) }

// handleDepthTile serves one color-by-depth XYZ PNG tile for the resolved tenant's bathymetry
// survey. PUBLIC (tenant required) and hand-mounted (binary image/png) — the generated strict
// GetDepthTile is intentionally NOT mounted. The y param may carry a ".png" suffix (MapLibre
// raster source URLs). 404 when there is no tenant; 204 when the tile is outside the survey
// coverage (or there is no survey); else 200 image/png with a 1-hour browser cache.
func (s *Server) handleDepthTile(w http.ResponseWriter, r *http.Request) {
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

	key := tileKey(t.ID, "depth", z, x, y)
	if cached, hit := s.tileCache.get(key); hit {
		writeTile(w, cached)
		return
	}

	png, hasContent, err := s.spatial.RenderDepthTile(r.Context(), t.ID, z, x, y)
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

// writeTile writes a cached/freshly-rendered tile: 204 for an empty (no-content) entry, else a
// cacheable PNG.
func writeTile(w http.ResponseWriter, png []byte) {
	if len(png) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(png)
}

// atoiParam parses a non-empty integer path param.
func atoiParam(s string) (int, bool) {
	if s == "" {
		return 0, false
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return 0, false
	}
	return n, true
}

// GetDepthTile satisfies the generated StrictServerInterface but is NOT mounted — the
// hand-mounted handleDepthTile wins on GET /map/depth-tiles/{z}/{x}/{y} (see router.go), since
// the strict response model can't carry an arbitrary binary body cleanly.
func (s *Server) GetDepthTile(_ context.Context, _ GetDepthTileRequestObject) (GetDepthTileResponseObject, error) {
	return GetDepthTile404Response{}, nil
}
