package auth

import "time"

const (
	loginFailureLimit = 5
	loginWindow       = 15 * time.Minute
	loginLockDuration = 15 * time.Minute
)

// loginAttempts is persisted on the global identity, never keyed by a submitted host or IP.
type loginAttempts struct {
	failures    int32
	windowStart time.Time
	lockedUntil time.Time
}

func (a loginAttempts) blocked(now time.Time) bool {
	return now.Before(a.lockedUntil)
}

// failed advances only an admitted attempt. Requests during a lock cannot extend it.
func (a loginAttempts) failed(now time.Time) loginAttempts {
	if a.windowStart.IsZero() || !now.Before(a.windowStart.Add(loginWindow)) {
		a = loginAttempts{windowStart: now}
	}
	a.failures++
	if a.failures >= loginFailureLimit {
		a.lockedUntil = now.Add(loginLockDuration)
	}
	return a
}
