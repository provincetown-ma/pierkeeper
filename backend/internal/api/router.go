package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// NewRouter wires the middleware chain and mounts the generated handlers, gating
// tenant-only routes with RequireTenant while leaving /health open.
func NewRouter(server *Server, resolver tenancy.Resolver, allowedOrigins []string) http.Handler {
	si := NewStrictHandler(server, nil)

	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP, middleware.Recoverer)
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   allowedOrigins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Authorization", "Content-Type"},
		AllowCredentials: true,
		MaxAge:           300,
	}))
	// Resolve tenant once for every request; downstream reads it from context only.
	r.Use(tenancy.Middleware(resolver))

	r.Route("/api/v1", func(r chi.Router) {
		// Liveness: no tenant required.
		r.Get("/health", si.GetHealth)

		// Tenant-scoped routes: 404 in platform context (don't reveal).
		r.Group(func(r chi.Router) {
			r.Use(tenancy.RequireTenant)
			r.Get("/tenant", si.GetTenant)
		})
	})

	return r
}
