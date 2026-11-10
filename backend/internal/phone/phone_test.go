package phone

import (
	"errors"
	"testing"
)

func TestNormalize(t *testing.T) {
	good := map[string]string{
		"508-555-0142":       "+15085550142",
		"(508) 555 0142":     "+15085550142",
		"508.555.0142":       "+15085550142",
		"1 508 555 0142":     "+15085550142",
		"+1 508 555 0142":    "+15085550142",
		"  +15085550142  ":   "+15085550142",
		"+44 20 7946 0958":   "+442079460958",
		"+442079460958":      "+442079460958",
		"+1 (508) 555-0142 ": "+15085550142",
	}
	for in, want := range good {
		got, err := Normalize(in)
		if err != nil || got != want {
			t.Errorf("Normalize(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{
		"", "   ", "555-0142", "123-456-7890", "508-155-0142", "5085550142x", "call after 5",
		"+0123456789", "+1234", "+1234567890123456", "1 123 456 7890", "00 44 20 7946 0958",
	} {
		got, err := Normalize(in)
		if !errors.Is(err, ErrInvalid) || got != "" {
			t.Errorf("Normalize(%q) = %q, %v; want ErrInvalid", in, got, err)
		}
	}
	if ErrInvalid.Error() != "Enter a 10-digit phone number, for example 508-555-0142." {
		t.Errorf("message: %q", ErrInvalid.Error())
	}
}

func TestFormat(t *testing.T) {
	cases := map[string]string{
		"+15085550142":  "(508) 555-0142",
		"+442079460958": "+442079460958",
		"":              "",
		"not a phone":   "not a phone",
	}
	for in, want := range cases {
		if got := Format(in); got != want {
			t.Errorf("Format(%q) = %q; want %q", in, got, want)
		}
	}
}
