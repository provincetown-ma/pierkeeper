package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5/middleware"
)

// GET /towns: every New England town as GeoJSON, for the map of the region. The body is the
// same for every visitor. It changes only at a deploy (internal/towns) or when the console
// links a town, so the server builds it at most once a minute and keeps a gzip copy. The
// body is about 1 MB of JSON.

// townsCache holds the last body of GET /towns and its gzip copy.
type townsCache struct {
	mu   sync.Mutex
	ttl  time.Duration
	now  func() time.Time
	at   time.Time
	body []byte
	gz   []byte
}

func newTownsCache(ttl time.Duration) *townsCache {
	return &townsCache{ttl: ttl, now: time.Now}
}

// get returns the body and its gzip copy. It calls build when the cache is empty or older
// than ttl, and it does not keep a failed build. The lock makes concurrent requests wait for
// one build instead of each running the query.
func (c *townsCache) get(ctx context.Context, build func(context.Context) (string, error)) ([]byte, []byte, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.body != nil && c.now().Sub(c.at) < c.ttl {
		return c.body, c.gz, nil
	}
	s, err := build(ctx)
	if err != nil {
		return nil, nil, err
	}
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return nil, nil, err
	}
	if _, err := zw.Write([]byte(s)); err != nil {
		return nil, nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, nil, err
	}
	c.body, c.gz, c.at = []byte(s), buf.Bytes(), c.now()
	return c.body, c.gz, nil
}

// clear drops the cached body, so the next request reads the towns again.
func (c *townsCache) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.body, c.gz = nil, nil
}

// acceptsGzip reports whether the request's Accept-Encoding names gzip.
func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		if name, _, _ := strings.Cut(part, ";"); strings.TrimSpace(name) == "gzip" {
			return true
		}
	}
	return false
}

// handleTowns serves GET /towns. Public, at the root and in any town: the body does not
// depend on the town. Hand-mounted, because the generated strict server cannot send the
// cached bytes and their gzip copy.
func (s *Server) handleTowns(w http.ResponseWriter, r *http.Request) {
	body, gz, err := s.townsCache.get(r.Context(), s.store.Queries().TownsFeatureCollection)
	if err != nil {
		log.Printf("api: req=%s towns: %v", middleware.GetReqID(r.Context()), err)
		writeAPIError(w, http.StatusInternalServerError,
			"Something went wrong on our end. The harbormaster's team has been notified.")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("Cache-Control", "public, max-age=300")
	h.Add("Vary", "Accept-Encoding")
	out := body
	if acceptsGzip(r) {
		h.Set("Content-Encoding", "gzip")
		out = gz
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out)
}
