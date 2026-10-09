package feed

import "testing"

func TestMoneyAndExcerpt(t *testing.T) {
	for in, want := range map[int]string{0: "$0.00", 5: "$0.05", 4000: "$40.00", 123456789: "$1,234,567.89", -1050: "-$10.50"} {
		if got := Money(in); got != want {
			t.Errorf("Money(%d) = %q, want %q", in, got, want)
		}
	}
	if got := Excerpt("  one\n two   three ", 100); got != "one two three" {
		t.Errorf("Excerpt joins lines: %q", got)
	}
	if got := Excerpt("abcdefghij", 4); got != "abcd…" {
		t.Errorf("Excerpt cuts: %q", got)
	}
}
