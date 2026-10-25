package insurance

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

//go:fix inline
func sp(s string) *string { return new(s) }

//go:fix inline
func fp(f float64) *float64 { return new(f) }

func TestNormalizeCopiesAndConverts(t *testing.T) {
	today := time.Date(2026, 4, 22, 0, 0, 0, 0, time.UTC)
	d := Normalize(RawAnswer{
		IsProofOfInsurance:    true,
		InsuredName:           new("  JANE MARINER & ALEX BOATWRIGHT "),
		Provider:              new("Harbor Mutual Insurance Company"),
		PolicyNumber:          new("POL0000001"),
		EffectiveDate:         new("2025-06-21"),
		ExpiryDate:            new("Jun 21, 2026"),
		LiabilityLimitDollars: new(float64(500000)),
		VesselName:            new("Sea Breeze"),
		HullID:                new("ABC12345D404"),
		AgentName:             new("Bay State Agency"),
		AgentPhone:            new("555-010-2883"),
		AgentEmail:            new("agent@example.com"),
		Warnings:              []string{"The certificate lists two insured names."},
	}, today)
	if !d.Readable {
		t.Fatal("readable")
	}
	f := d.Fields
	if *f.InsuredName != "JANE MARINER & ALEX BOATWRIGHT" || *f.ExpiryDate != "2026-06-21" || *f.EffectiveDate != "2025-06-21" {
		t.Fatalf("fields: %+v", f)
	}
	if *f.LiabilityLimitCents != 50000000 {
		t.Fatalf("cents: %d", *f.LiabilityLimitCents)
	}
	if len(d.Notes) != 1 || d.Notes[0] != "The certificate lists two insured names." {
		t.Fatalf("notes: %v", d.Notes)
	}
}

func TestNormalizeNotes(t *testing.T) {
	today := time.Date(2026, 4, 22, 0, 0, 0, 0, time.UTC)

	// Reversed dates
	d := Normalize(RawAnswer{IsProofOfInsurance: true, EffectiveDate: new("2026-06-21"), ExpiryDate: new("2025-06-21")}, today)
	if d.Fields.EffectiveDate == nil || d.Fields.ExpiryDate == nil || !hasNote(d, "look reversed") {
		t.Fatalf("reversed dates keep both + a note: %+v", d)
	}

	// Equal dates are not reversed
	d = Normalize(RawAnswer{IsProofOfInsurance: true, EffectiveDate: new("2026-06-21"), ExpiryDate: new("2026-06-21")}, today)
	if !hasNote(d, "look reversed") {
		// Equal dates should not trigger reversed note
	} else {
		t.Fatalf("equal dates should not be reversed: %+v", d)
	}

	// Expired date
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: new("2024-06-10")}, today)
	if !hasNote(d, "expired on Jun 10, 2024") {
		t.Fatalf("expired note: %v", d.Notes)
	}

	// Bad date format
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: new("sometime")}, today)
	if d.Fields.ExpiryDate != nil || !hasNote(d, "could not read the expiry date") {
		t.Fatalf("bad date → null + note: %+v", d)
	}

	// Negative limit
	d = Normalize(RawAnswer{IsProofOfInsurance: true, LiabilityLimitDollars: new(float64(-5))}, today)
	if d.Fields.LiabilityLimitCents != nil || !hasNote(d, "could not read the liability limit") {
		t.Fatalf("negative limit dropped + note: %+v", d)
	}

	// Huge limit (>= 1e12)
	d = Normalize(RawAnswer{IsProofOfInsurance: true, LiabilityLimitDollars: new(1e13)}, today)
	if d.Fields.LiabilityLimitCents != nil || !hasNote(d, "could not read the liability limit") {
		t.Fatalf("huge limit dropped + note: %+v", d)
	}

	// Normal money values
	d = Normalize(RawAnswer{IsProofOfInsurance: true, LiabilityLimitDollars: new(1234.567)}, today)
	if d.Fields.LiabilityLimitCents == nil || *d.Fields.LiabilityLimitCents != 123457 {
		t.Fatalf("1234.567 → 123457: %v", d.Fields.LiabilityLimitCents)
	}

	d = Normalize(RawAnswer{IsProofOfInsurance: true, LiabilityLimitDollars: new(float64(0))}, today)
	if d.Fields.LiabilityLimitCents == nil || *d.Fields.LiabilityLimitCents != 0 {
		t.Fatalf("0 → 0 (not nil): %v", d.Fields.LiabilityLimitCents)
	}

	// NUL in the middle
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: new("ab\x00cd")}, today)
	if *d.Fields.InsuredName != "abcd" {
		t.Fatalf("NUL in middle removed: %q", *d.Fields.InsuredName)
	}

	// Multibyte character cut
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: new(strings.Repeat("é", 300))}, today)
	if d.Fields.InsuredName == nil || utf8.RuneCountInString(*d.Fields.InsuredName) != 200 || !utf8.ValidString(*d.Fields.InsuredName) {
		t.Fatalf("multibyte cut to 200 runes: count=%d valid=%v", utf8.RuneCountInString(*d.Fields.InsuredName), utf8.ValidString(*d.Fields.InsuredName))
	}

	// Invalid UTF-8 is cleaned
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: new("Jos\xffé")}, today)
	if d.Fields.InsuredName == nil || !utf8.ValidString(*d.Fields.InsuredName) || !strings.Contains(*d.Fields.InsuredName, "Jos") || !strings.Contains(*d.Fields.InsuredName, "é") {
		t.Fatalf("invalid UTF-8 cleaned: %q", *d.Fields.InsuredName)
	}

	// Blank is not found
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: new("   ")}, today)
	if d.Fields.InsuredName != nil {
		t.Fatal("blank is not found")
	}

	// Warnings capped at 5, plus other notes
	d = Normalize(RawAnswer{
		IsProofOfInsurance: true,
		ExpiryDate:         new("sometime"),
		Warnings:           []string{"W1", "W2", "W3", "W4", "W5", "W6", "W7"},
	}, today)
	if len(d.Notes) != 6 {
		t.Fatalf("bad date note + 5 warnings = 6 notes: got %d notes: %v", len(d.Notes), d.Notes)
	}

	// Warning with NUL is cleaned
	d = Normalize(RawAnswer{
		IsProofOfInsurance: true,
		Warnings:           []string{"Test\x00Warning"},
	}, today)
	if len(d.Notes) != 1 || d.Fields.InsuredName != nil || d.Notes[0] != "TestWarning" {
		t.Fatalf("warning with NUL cleaned: %v", d.Notes)
	}
}

func TestCleanDateLayouts(t *testing.T) {
	// Test each layout parses to the same date
	validCases := []struct {
		name  string
		input string
	}{
		{"ISO", "2026-06-21"},
		{"Jan 2", "Jun 21, 2026"},
		{"January 2", "June 21, 2026"},
		{"MM/DD/YYYY", "06/21/2026"},
		{"M/D/YYYY", "6/21/2026"},
		{"2 Mon", "21 Jun 2026"},
		{"02 Mon", "21 Jun 2026"},
	}

	today := time.Date(2026, 4, 22, 0, 0, 0, 0, time.UTC)
	for _, tc := range validCases {
		d := Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: new(tc.input)}, today)
		if d.Fields.ExpiryDate == nil || *d.Fields.ExpiryDate != "2026-06-21" {
			t.Errorf("%s: got %v, want 2026-06-21", tc.name, d.Fields.ExpiryDate)
		}
	}

	// Day-first format (21/06/2026) should fail to parse
	d := Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: new("21/06/2026")}, today)
	if d.Fields.ExpiryDate != nil || !hasNote(d, "could not read the expiry date") {
		t.Errorf("day-first format should fail to parse: got %v, notes: %v", d.Fields.ExpiryDate, d.Notes)
	}
}

func TestExpiryBoundary(t *testing.T) {
	// Same day as expiry (at 15:00 UTC) is not expired (UTC calendar day)
	today := time.Date(2026, 6, 21, 15, 0, 0, 0, time.UTC)
	d := Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: new("2026-06-21")}, today)
	if hasNote(d, "expired") {
		t.Fatalf("same day should not be expired: %v", d.Notes)
	}

	// Day before expiry is not expired
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: new("2026-06-22")}, today)
	if hasNote(d, "expired") {
		t.Fatalf("future expiry should not be expired: %v", d.Notes)
	}

	// Day after expiry is expired
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: new("2026-06-20")}, today)
	if !hasNote(d, "expired") {
		t.Fatalf("past expiry should be expired: %v", d.Notes)
	}
}

func TestNormalizeNotACertificate(t *testing.T) {
	d := Normalize(RawAnswer{IsProofOfInsurance: false, InsuredName: new("Jane")}, time.Now())
	if d.Readable || d.Fields.InsuredName != nil || !hasNote(d, "does not look like a certificate") {
		t.Fatalf("%+v", d)
	}
}

func TestUnreadableDraft(t *testing.T) {
	d := Unreadable()
	if d.Readable || len(d.Notes) != 1 || !strings.Contains(d.Notes[0], "could not read this certificate") {
		t.Fatalf("%+v", d)
	}
}

func hasNote(d Draft, s string) bool {
	for _, n := range d.Notes {
		if strings.Contains(n, s) {
			return true
		}
	}
	return false
}
