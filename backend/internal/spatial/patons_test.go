package spatial

import "testing"

func TestFormatDMS(t *testing.T) {
	got := FormatDMS(42.05, -70.18)
	want := `42°03'00.0"N, 070°10'48.0"W`
	if got != want {
		t.Fatalf("FormatDMS(42.05, -70.18) = %q, want %q", got, want)
	}
	gotSE := FormatDMS(-12.5, 135.25)
	wantSE := `12°30'00.0"S, 135°15'00.0"E`
	if gotSE != wantSE {
		t.Fatalf("FormatDMS(-12.5, 135.25) = %q, want %q", gotSE, wantSE)
	}
}
