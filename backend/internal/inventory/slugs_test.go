package inventory

import (
	"errors"
	"strings"
	"testing"
)

func TestSlugBase(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"Kayak racks", "kayak-racks"},
		{"  Ryder St. ", "ryder-st"},
		{"!!!", "inventory"},
		{"Permit", "permit"},
		{strings.Repeat("ab-", 40), truncSlug(strings.Repeat("ab-", 40), MaxSlugLen)},
	} {
		got := slugBase(c.in)
		if got != c.want {
			t.Errorf("slugBase(%q) = %q, want %q", c.in, got, c.want)
		}
		if len(got) > MaxSlugLen || strings.HasSuffix(got, "-") {
			t.Errorf("slugBase(%q) = %q: too long or ends in a hyphen", c.in, got)
		}
	}
}

func TestCleanSlug(t *testing.T) {
	if s, err := cleanSlug("slug", " Kayak-Racks "); err != nil || s != "kayak-racks" {
		t.Fatalf("cleanSlug = %q, %v", s, err)
	}
	for _, bad := range []string{"", "bad slug", "-x", "x--y", strings.Repeat("a", MaxSlugLen+1)} {
		_, err := cleanSlug("slug", bad)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "slug" || !errors.Is(err, ErrInvalid) {
			t.Errorf("cleanSlug(%q) = %v, want a slug FieldError", bad, err)
		}
	}
	if s, err := optionalSlug("slug", "  "); err != nil || s != "" {
		t.Fatalf("optionalSlug blank = %q, %v", s, err)
	}
}

func TestSlugTakenMessage(t *testing.T) {
	err := slugTaken("slug", "kayak-racks", "Kayak racks")
	if err.Error() != "kayak-racks is already used by Kayak racks." || !errors.Is(err, ErrSlugTaken) {
		t.Fatalf("slugTaken = %v", err)
	}
	if got := slugTaken("slug", "x", "").Error(); got != "x is already used by another inventory." {
		t.Fatalf("slugTaken without holder = %q", got)
	}
	if got := slugTaken("slug", "ryder-st", "Ryder St.").Error(); got != "ryder-st is already used by Ryder St." {
		t.Fatalf("slugTaken with a period = %q", got)
	}
}
