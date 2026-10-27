package auth

import (
	"testing"
	"time"
)

func TestLoginAttemptsLockAndExpire(t *testing.T) {
	now := time.Date(2026, 10, 26, 12, 0, 0, 0, time.UTC)
	var a loginAttempts
	for n := 1; n <= loginFailureLimit; n++ {
		if a.blocked(now) {
			t.Fatalf("attempt %d was blocked before the failure limit", n)
		}
		a = a.failed(now)
		if a.failures != int32(n) {
			t.Fatalf("failures = %d, want %d", a.failures, n)
		}
	}
	if !a.blocked(now.Add(loginLockDuration - time.Nanosecond)) {
		t.Fatal("lock ended early")
	}
	if a.blocked(now.Add(loginLockDuration)) {
		t.Fatal("lock did not expire at its boundary")
	}
	a = a.failed(now.Add(loginLockDuration))
	if a.failures != 1 || a.blocked(now.Add(loginLockDuration)) {
		t.Fatal("expired lock did not start a fresh attempt window")
	}
}

func TestLoginAttemptsWindowBoundary(t *testing.T) {
	now := time.Date(2026, 10, 26, 12, 0, 0, 0, time.UTC)
	a := (loginAttempts{}).failed(now)
	a = a.failed(now.Add(loginWindow - time.Nanosecond))
	if a.failures != 2 || !a.windowStart.Equal(now) {
		t.Fatal("failures within the window did not accumulate")
	}
	a = a.failed(now.Add(loginWindow))
	if a.failures != 1 || !a.windowStart.Equal(now.Add(loginWindow)) {
		t.Fatal("window did not reset at its boundary")
	}
}
