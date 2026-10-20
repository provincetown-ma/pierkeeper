package feed

import (
	"strings"
	"testing"
	"time"
)

func TestSinceKeyRoundTrip(t *testing.T) {
	at := time.Date(2026, 10, 9, 14, 3, 7, 123456000, time.UTC)
	key := FormatSinceKey(at, 42)
	got, id, err := ParseSinceKey(key)
	if err != nil || !got.Equal(at) || id != 42 {
		t.Fatalf("round trip %q: %v %d %v", key, got, id, err)
	}
	for _, bad := range []string{"", "x", "2026-10-09T14:03:07Z", "2026-10-09T14:03:07Z|x", "nope|1"} {
		if _, _, err := ParseSinceKey(bad); err == nil {
			t.Fatalf("%q should be refused", bad)
		}
	}
}

func TestSplitCategoriesAndEscape(t *testing.T) {
	if got := SplitCategories(" applications, ,messages,"); strings.Join(got, "|") != "applications|messages" {
		t.Fatalf("split: %v", got)
	}
	if got := likeEscaper.Replace(`100%_a\b`); got != `100\%\_a\\b` {
		t.Fatalf("escape: %s", got)
	}
}

func TestPublicStaffName(t *testing.T) {
	cases := map[string]string{
		"Boss Admin":      "Boss Admin",
		"  Jane Doe ":     "Jane Doe",
		"":                "The harbormaster",
		"   ":             "The harbormaster",
		"boss@ptown.test": "The harbormaster",
		"Jane (j@x.gov)":  "The harbormaster",
	}
	for in, want := range cases {
		if got := PublicStaffName(in); got != want {
			t.Fatalf("PublicStaffName(%q) = %q, want %q", in, got, want)
		}
	}
}
