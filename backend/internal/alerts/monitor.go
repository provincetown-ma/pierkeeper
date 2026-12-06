package alerts

import (
	"context"
	"fmt"
	"log/slog"
	"time"
)

// Probe runs the health checks. Nil = healthy; an error carries the detail
// ("postgis unavailable: …").
type Probe func(ctx context.Context) error

// FailuresToAlert is how many failed checks in a row fire the health alert.
const FailuresToAlert = 3

// Monitor runs the same checks as GET /api/v1/health on a timer and alerts when they
// keep failing. It catches the class of failure that once looked green for hours (a
// PostGIS outage). It cannot report its own crash: an external uptime monitor must
// watch /api/v1/health too.
type Monitor struct {
	a        *Alerter
	probe    Probe
	Interval time.Duration

	failures int
	lastErr  error
}

// NewMonitor returns a Monitor that checks every 60 seconds.
func NewMonitor(a *Alerter, probe Probe) *Monitor {
	return &Monitor{a: a, probe: probe, Interval: 60 * time.Second}
}

// Step runs one check. After FailuresToAlert failures in a row it fires the health alert
// (again each hour while it fails); the first success after that sends the recovery
// email. It also checks the spikes for recovery.
func (m *Monitor) Step(ctx context.Context) {
	cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	err := m.probe(cctx)
	cancel()
	if err != nil {
		m.failures++
		m.lastErr = err
		if m.failures == FailuresToAlert {
			// Once, when the alert starts: the Error record is a Sentry issue
			// (internal/errorreport), and Sentry emails it. ALERT_EMAILS stays optional.
			slog.ErrorContext(ctx, "alerts: health check failing", "failures", m.failures, "err", err)
		}
		if m.failures >= FailuresToAlert {
			m.a.Fire(KeyHealth, m.a.Subject("health check failing"), []string{
				fmt.Sprintf("The health check failed %d times in a row (one check every %s).", m.failures, m.Interval),
				"Detail: " + Cut(err.Error(), 500),
				"GET /api/v1/health answers 503 with the same detail. Read the deploy logs and the database service.",
			})
		}
	} else {
		if m.failures >= FailuresToAlert {
			m.a.Resolve(KeyHealth, m.a.Subject("health check passing again"), []string{
				fmt.Sprintf("The health check passed after %d failures in a row.", m.failures),
				"The last failure was: " + Cut(m.lastErr.Error(), 500),
			})
		}
		m.failures = 0
		m.lastErr = nil
	}
	m.a.Tick()
}

// Run checks every Interval until ctx ends.
func (m *Monitor) Run(ctx context.Context) {
	t := time.NewTicker(m.Interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			m.Step(ctx)
		}
	}
}
