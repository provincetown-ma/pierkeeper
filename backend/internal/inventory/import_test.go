package inventory

import (
	"math"
	"strings"
	"testing"
)

func TestCheckImportRows(t *testing.T) {
	rows, errs := checkImportRows([]ImportUnit{
		{Code: " 001 ", Group: "  Ryder St. ", Traits: map[string]any{"level": " Top ", "note": "", "x": nil}, Point: []float64{-70.18, 42.05}},
		{Code: "001"},                                  // twice in the request
		{Code: "  "},                                   // no code
		{Code: strings.Repeat("9", 51)},                // too long
		{Code: "005", Point: []float64{200, 42}},       // outside the map
		{Code: "006", Point: []float64{-70}},           // not a pair
		{Code: "007", Group: strings.Repeat("g", 201)}, // group name too long
	})
	r := rows[0]
	if r.code != "001" || r.group != "Ryder St." || len(r.traits) != 1 || r.traits["level"] != "Top" ||
		r.geom != `{"type":"Point","coordinates":[-70.18,42.05]}` {
		t.Fatalf("row 0: %+v", r)
	}
	want := []struct {
		index int
		field string
	}{{1, "code"}, {2, "code"}, {3, "code"}, {4, "point"}, {5, "point"}, {6, "group"}}
	if errs.Total != len(want) || len(errs.Rows) != len(want) {
		t.Fatalf("errors: %+v", errs)
	}
	for i, w := range want {
		if errs.Rows[i].Index != w.index || errs.Rows[i].Field != w.field {
			t.Fatalf("error %d: %+v, want %+v", i, errs.Rows[i], w)
		}
	}
	if !strings.Contains(errs.Rows[0].Message, "also unit 1") {
		t.Fatalf("duplicate message: %q", errs.Rows[0].Message)
	}
	if rows[1].code != "" {
		t.Fatal("a refused row keeps no code")
	}
}

func TestImportErrorCapsRows(t *testing.T) {
	e := &ImportError{}
	for i := 0; i < 150; i++ {
		e.add(i, "c", "code", "m")
	}
	if e.Total != 150 || len(e.Rows) != maxRowErrors || !strings.HasPrefix(e.Error(), "150 units") {
		t.Fatalf("cap: total %d rows %d %q", e.Total, len(e.Rows), e.Error())
	}
}

func TestPointGeoJSON(t *testing.T) {
	for _, p := range [][]float64{{math.NaN(), 1}, {1, math.Inf(1)}, {-181, 0}, {0, 91}, {}, {1, 2, 3}} {
		if _, err := pointGeoJSON(p); err == nil {
			t.Fatalf("%v: want an error", p)
		}
	}
	if g, err := pointGeoJSON([]float64{180, -90}); err != nil || g != `{"type":"Point","coordinates":[180,-90]}` {
		t.Fatalf("edge point: %q %v", g, err)
	}
}

func TestCleanOptions(t *testing.T) {
	got := cleanOptions([]string{" Top ", "", "Top", "  ", "Bottom"})
	if len(got) != 2 || got[0] != "Top" || got[1] != "Bottom" {
		t.Fatalf("clean options: %q", got)
	}
}
