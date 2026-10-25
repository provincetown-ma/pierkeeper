package api

import (
	"log/slog"
	"net/http"
)

// The server's own OIDC issuer (internal/workloadid), for Claude workload identity
// federation. Anthropic fetches these two documents to verify the identity tokens the server
// signs. Both are public by design: they hold only public keys. Hand-mounted at the top
// level (not under /api/v1), because the issuer URL is https://<PLATFORM_HOST>/oidc.

// handleOIDCDiscovery serves GET /oidc/.well-known/openid-configuration.
func (s *Server) handleOIDCDiscovery(w http.ResponseWriter, r *http.Request) {
	if s.issuer == nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, http.StatusOK, s.issuer.Discovery())
}

// handleOIDCJWKS serves GET /oidc/jwks.json: every live public key.
func (s *Server) handleOIDCJWKS(w http.ResponseWriter, r *http.Request) {
	if s.issuer == nil {
		http.NotFound(w, r)
		return
	}
	set, err := s.issuer.JWKS(r.Context())
	if err != nil {
		slog.Error("oidc: read the signing keys", "err", err)
		writeAPIError(w, http.StatusServiceUnavailable, "The signing keys could not be read.")
		return
	}
	// Short: a new key must reach Anthropic's cache before it signs (workloadid.Warmup).
	w.Header().Set("Cache-Control", "public, max-age=30")
	writeJSON(w, http.StatusOK, set)
}
