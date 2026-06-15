package applications

import (
	"testing"
	"time"
)

// permitExpiry is the pure (today, policy) → expiry computation used at grant. These tests
// pin a fixed `today` (no time.Now()) so the math is deterministic.
func TestPermitExpiry(t *testing.T) {
	today := time.Date(2026, time.June, 15, 0, 0, 0, 0, time.UTC)

	// billing_period delegates to addPeriod (today's behavior).
	t.Run("billing_period annual delegates", func(t *testing.T) {
		got, ok := permitExpiry(today, expireBillingPeriod, 0, periodAnnual)
		if !ok {
			t.Fatal("expected an expiry for billing_period/annual")
		}
		want, _ := addPeriod(today, periodAnnual)
		if !got.Equal(want) {
			t.Fatalf("billing_period: got %v want %v", got, want)
		}
	})

	t.Run("billing_period one_time → NULL", func(t *testing.T) {
		if _, ok := permitExpiry(today, expireBillingPeriod, 0, periodOneTime); ok {
			t.Fatal("one_time should have no expiry")
		}
	})

	// none never expires.
	t.Run("none → NULL", func(t *testing.T) {
		if _, ok := permitExpiry(today, expireNone, 12, periodAnnual); ok {
			t.Fatal("none should have no expiry regardless of other params")
		}
	})

	// interval → today + N months.
	t.Run("interval 60 months → +5 years", func(t *testing.T) {
		got, ok := permitExpiry(today, expireInterval, 60, periodOneTime)
		if !ok {
			t.Fatal("expected an expiry for interval mode")
		}
		want := time.Date(2031, time.June, 15, 0, 0, 0, 0, time.UTC)
		if !got.Equal(want) {
			t.Fatalf("interval 60mo: got %v want %v", got, want)
		}
	})

	t.Run("interval 3 months", func(t *testing.T) {
		got, ok := permitExpiry(today, expireInterval, 3, periodOneTime)
		if !ok {
			t.Fatal("expected an expiry")
		}
		want := time.Date(2026, time.September, 15, 0, 0, 0, 0, time.UTC)
		if !got.Equal(want) {
			t.Fatalf("interval 3mo: got %v want %v", got, want)
		}
	})

	t.Run("interval < 1 → NULL", func(t *testing.T) {
		if _, ok := permitExpiry(today, expireInterval, 0, periodAnnual); ok {
			t.Fatal("interval with 0 months should have no expiry")
		}
	})

	// calendar_year_end → Dec 31 of the grant year.
	t.Run("calendar_year_end → Dec 31 this year", func(t *testing.T) {
		got, ok := permitExpiry(today, expireCalendarYear, 0, periodOneTime)
		if !ok {
			t.Fatal("expected an expiry for calendar_year_end")
		}
		want := time.Date(2026, time.December, 31, 0, 0, 0, 0, time.UTC)
		if !got.Equal(want) {
			t.Fatalf("calendar_year_end: got %v want %v", got, want)
		}
	})

	// unknown mode falls back to billing_period.
	t.Run("unknown mode → billing_period fallback", func(t *testing.T) {
		got, ok := permitExpiry(today, "bogus", 0, periodMonthly)
		want, wantOK := addPeriod(today, periodMonthly)
		if ok != wantOK || !got.Equal(want) {
			t.Fatalf("unknown mode: got (%v,%v) want (%v,%v)", got, ok, want, wantOK)
		}
	})
}
