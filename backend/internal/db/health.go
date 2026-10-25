package db

import (
	"context"
	"errors"
	"time"
)

// HealthCheck is the result of CheckHealth.
type HealthCheck struct {
	DatabaseOK bool
	PostGISOK  bool
	Detail     string // empty when healthy
}

// OK reports whether every dependency answered.
func (h HealthCheck) OK() bool { return h.DatabaseOK && h.PostGISOK }

// Err is nil when healthy, else an error with the detail (for alerts.Probe).
func (h HealthCheck) Err() error {
	if h.OK() {
		return nil
	}
	return errors.New(h.Detail)
}

// CheckHealth runs the dependency checks the app cannot serve without: a trivial query,
// then postgis_version(). GET /api/v1/health and the alert monitor both use it, so they
// can never disagree. A 3-second ceiling keeps a hung pool from hanging the check.
func (s *Store) CheckHealth(ctx context.Context) HealthCheck {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := s.pool.QueryRow(ctx, "SELECT 1").Scan(new(int)); err != nil {
		return HealthCheck{Detail: "database unreachable: " + err.Error()}
	}
	if err := s.pool.QueryRow(ctx, "SELECT postgis_version()").Scan(new(string)); err != nil {
		// The spatial domain — maps, mooring placement, permit areas — is unusable
		// without PostGIS, so a reachable database with no PostGIS is still degraded.
		return HealthCheck{DatabaseOK: true, Detail: "postgis unavailable: " + err.Error()}
	}
	return HealthCheck{DatabaseOK: true, PostGISOK: true}
}
