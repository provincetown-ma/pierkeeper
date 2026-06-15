package applications

import (
	"testing"
	"time"
)

func date(y int, m time.Month, d int) time.Time {
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// renewExpiry chains the NEXT term off the permit's CURRENT period_end (not today). Pin a fixed
// currentEnd so the math is deterministic.
func TestRenewExpiry(t *testing.T) {
	cur := date(2026, time.December, 31)

	t.Run("interval 12 months → +1 year off currentEnd", func(t *testing.T) {
		got, ok := renewExpiry(cur, expireInterval, 12, periodOneTime)
		if !ok {
			t.Fatal("expected a next term for interval mode")
		}
		if want := date(2027, time.December, 31); !got.Equal(want) {
			t.Fatalf("interval 12mo: got %v want %v", got, want)
		}
	})

	t.Run("interval 3 months", func(t *testing.T) {
		got, ok := renewExpiry(date(2026, time.June, 15), expireInterval, 3, periodOneTime)
		if !ok {
			t.Fatal("expected a next term")
		}
		if want := date(2026, time.September, 15); !got.Equal(want) {
			t.Fatalf("interval 3mo: got %v want %v", got, want)
		}
	})

	t.Run("interval < 1 → false", func(t *testing.T) {
		if _, ok := renewExpiry(cur, expireInterval, 0, periodAnnual); ok {
			t.Fatal("interval with 0 months should yield no next term")
		}
	})

	t.Run("calendar_year_end → next Dec 31", func(t *testing.T) {
		got, ok := renewExpiry(cur, expireCalendarYear, 0, periodOneTime)
		if !ok {
			t.Fatal("expected a next term for calendar_year_end")
		}
		if want := date(2027, time.December, 31); !got.Equal(want) {
			t.Fatalf("calendar_year_end: got %v want %v", got, want)
		}
	})

	t.Run("calendar_year_end from a mid-year end still → next Dec 31", func(t *testing.T) {
		got, _ := renewExpiry(date(2026, time.July, 1), expireCalendarYear, 0, periodOneTime)
		if want := date(2027, time.December, 31); !got.Equal(want) {
			t.Fatalf("calendar_year_end mid-year: got %v want %v", got, want)
		}
	})

	t.Run("billing_period annual → +1 year off currentEnd", func(t *testing.T) {
		got, ok := renewExpiry(cur, expireBillingPeriod, 0, periodAnnual)
		if !ok {
			t.Fatal("expected a next term for billing_period/annual")
		}
		want, _ := addPeriod(cur, periodAnnual)
		if !got.Equal(want) {
			t.Fatalf("billing_period annual: got %v want %v", got, want)
		}
	})

	t.Run("billing_period one_time → false (no chainable term)", func(t *testing.T) {
		if _, ok := renewExpiry(cur, expireBillingPeriod, 0, periodOneTime); ok {
			t.Fatal("one_time billing period has no next term")
		}
	})

	t.Run("none → false (non-expiring isn't renewable)", func(t *testing.T) {
		if _, ok := renewExpiry(cur, expireNone, 12, periodAnnual); ok {
			t.Fatal("none should yield no next term")
		}
	})

	t.Run("unknown mode → billing_period fallback", func(t *testing.T) {
		got, ok := renewExpiry(cur, "bogus", 0, periodMonthly)
		want, wantOK := addPeriod(cur, periodMonthly)
		if ok != wantOK || !got.Equal(want) {
			t.Fatalf("unknown mode: got (%v,%v) want (%v,%v)", got, ok, want, wantOK)
		}
	})
}

func TestRenewableNow(t *testing.T) {
	end := date(2026, time.December, 31)
	grace := 30 // window closes 2027-01-30

	t.Run("not renewable type → false", func(t *testing.T) {
		if renewableNow(false, &end, grace, date(2026, time.December, 1)) {
			t.Fatal("a non-renewable type is never renewable")
		}
	})

	t.Run("no expiry (nil period_end) → false", func(t *testing.T) {
		if renewableNow(true, nil, grace, date(2026, time.December, 1)) {
			t.Fatal("a permit with no expiry can't be renewed")
		}
	})

	t.Run("early (before expiry) → true (early renewal allowed)", func(t *testing.T) {
		if !renewableNow(true, &end, grace, date(2026, time.June, 1)) {
			t.Fatal("the holder may renew anytime up through the grace end")
		}
	})

	t.Run("exactly on period_end → true", func(t *testing.T) {
		if !renewableNow(true, &end, grace, end) {
			t.Fatal("on the expiry date the window is still open")
		}
	})

	t.Run("within grace → true", func(t *testing.T) {
		if !renewableNow(true, &end, grace, date(2027, time.January, 15)) {
			t.Fatal("within the grace window renewal stays open")
		}
	})

	t.Run("exactly on grace end → true (inclusive)", func(t *testing.T) {
		if !renewableNow(true, &end, grace, date(2027, time.January, 30)) {
			t.Fatal("the grace end is inclusive")
		}
	})

	t.Run("past grace end → false (window closed)", func(t *testing.T) {
		if renewableNow(true, &end, grace, date(2027, time.January, 31)) {
			t.Fatal("past the grace window renewal is closed")
		}
	})

	t.Run("zero grace, day after expiry → false", func(t *testing.T) {
		if renewableNow(true, &end, 0, date(2027, time.January, 1)) {
			t.Fatal("with no grace, the day after expiry is closed")
		}
	})
}
