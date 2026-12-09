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

func TestValidateGeoJSONPointRejectsNull(t *testing.T) {
	for _, bad := range []string{
		`{"type":"Point","coordinates":[null,42.05]}`,
		`{"type":"Point","coordinates":[-70.18,null]}`,
		`{"type":"Point","coordinates":[null,null]}`,
	} {
		if _, err := validateGeoJSONPoint(bad); err == nil {
			t.Fatalf("validateGeoJSONPoint(%s) succeeded, want error", bad)
		}
	}
	got, err := validateGeoJSONPoint(`{"type":"Point","coordinates":[-70.18, 42.05]}`)
	if err != nil {
		t.Fatalf("validateGeoJSONPoint(valid) = %v", err)
	}
	if got != `{"type":"Point","coordinates":[-70.18,42.05]}` {
		t.Fatalf("validateGeoJSONPoint normalized = %q", got)
	}
}
