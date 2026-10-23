package insurance

import (
	"strings"
	"testing"
	"time"
)

func sp(s string) *string   { return &s }
func fp(f float64) *float64 { return &f }

func TestNormalizeCopiesAndConverts(t *testing.T) {
	today := time.Date(2026, 4, 22, 0, 0, 0, 0, time.UTC)
	d := Normalize(RawAnswer{
		IsProofOfInsurance:    true,
		InsuredName:           sp("  JANE MARINER & ALEX BOATWRIGHT "),
		Provider:              sp("Harbor Mutual Insurance Company"),
		PolicyNumber:          sp("POL0000001"),
		EffectiveDate:         sp("2025-06-21"),
		ExpiryDate:            sp("Jun 21, 2026"),
		LiabilityLimitDollars: fp(500000),
		VesselName:            sp("Sea Breeze"),
		HullID:                sp("ABC12345D404"),
		AgentName:             sp("Bay State Agency"),
		AgentPhone:            sp("555-010-2883"),
		AgentEmail:            sp("agent@example.com"),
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
	d := Normalize(RawAnswer{IsProofOfInsurance: true, EffectiveDate: sp("2026-06-21"), ExpiryDate: sp("2025-06-21")}, today)
	if d.Fields.EffectiveDate == nil || d.Fields.ExpiryDate == nil || !hasNote(d, "look reversed") {
		t.Fatalf("reversed dates keep both + a note: %+v", d)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: sp("2024-06-10")}, today)
	if !hasNote(d, "expired on Jun 10, 2024") {
		t.Fatalf("expired note: %v", d.Notes)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: sp("sometime")}, today)
	if d.Fields.ExpiryDate != nil || !hasNote(d, "could not read the expiry date") {
		t.Fatalf("bad date → null + note: %+v", d)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, LiabilityLimitDollars: fp(-5)}, today)
	if d.Fields.LiabilityLimitCents != nil {
		t.Fatal("a negative limit is dropped")
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: sp(strings.Repeat("x", 300) + "\x00")}, today)
	if n := len(*d.Fields.InsuredName); n != 200 {
		t.Fatalf("cut to 200, NUL removed: %d", n)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: sp("   ")}, today)
	if d.Fields.InsuredName != nil {
		t.Fatal("blank is not found")
	}
}

func TestNormalizeNotACertificate(t *testing.T) {
	d := Normalize(RawAnswer{IsProofOfInsurance: false, InsuredName: sp("Jane")}, time.Now())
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
