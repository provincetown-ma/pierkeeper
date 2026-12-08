package towns_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"io/fs"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/arelenglish/harbor_master/backend/internal/towns"
)

// gz compresses s.
func gz(t *testing.T, s string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := gzip.NewWriter(&b)
	if _, err := w.Write([]byte(s)); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

const square = `{"type":"Polygon","coordinates":[[[-70.2,42.0],[-70.1,42.0],[-70.1,42.1],[-70.2,42.1],[-70.2,42.0]]]}`

func feature(geoid, name, state string) string {
	return `{"type":"Feature","properties":{"geoid":"` + geoid + `","name":"` + name + `","state":"` + state + `"},"geometry":` + square + `}`
}

func collection(features ...string) string {
	return `{"type":"FeatureCollection","features":[` + strings.Join(features, ",") + `]}`
}

// The embedded files hold every New England town: six states, about 1,600 towns, and both
// demo towns, under 5 MB (10 m) and 2 MB (25 m display).
func TestEmbeddedFile(t *testing.T) {
	info, err := fs.Stat(towns.Data, towns.FileName)
	if err != nil {
		t.Fatal(err)
	}
	if info.Size() >= 5_000_000 {
		t.Fatalf("%s is %d bytes; it must stay under 5 MB", towns.FileName, info.Size())
	}
	displayInfo, err := fs.Stat(towns.Data, towns.DisplayFileName)
	if err != nil {
		t.Fatal(err)
	}
	if displayInfo.Size() >= 2_000_000 {
		t.Fatalf("%s is %d bytes; it must stay under 2 MB", towns.DisplayFileName, displayInfo.Size())
	}
	f, err := towns.ReadPair(towns.Data, towns.FileName, towns.DisplayFileName)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(f.Towns); n < 1500 || n > 1700 {
		t.Fatalf("%d towns, want about 1,600", n)
	}
	states := map[string]int{}
	byGeoid := map[string]towns.Town{}
	for _, tw := range f.Towns {
		if len(tw.DisplayGeometry) == 0 {
			t.Fatalf("%s (%s) has empty DisplayGeometry", tw.Name, tw.Geoid)
		}
		states[tw.State]++
		byGeoid[tw.Geoid] = tw
	}
	if len(states) != 6 {
		t.Fatalf("states %v, want the six New England states", states)
	}
	for geoid, name := range map[string]string{"2500155500": "Provincetown", "2500926150": "Gloucester"} {
		if tw := byGeoid[geoid]; tw.Name != name || tw.State != "MA" {
			t.Fatalf("%s = %+v, want %s, MA", geoid, tw, name)
		}
	}
	if len(f.SHA256) != 64 {
		t.Fatalf("sha256 %q", f.SHA256)
	}
}

// Read refuses a file that is not a clean list of New England towns. Sync reads first, so it
// refuses the same files before it touches a database (nil here).
func TestReadRefusesABadFile(t *testing.T) {
	cases := map[string][]byte{
		"not gzip":          []byte("plain text"),
		"not GeoJSON":       gz(t, "[1, 2"),
		"not a collection":  gz(t, `{"type":"Feature"}`),
		"no towns":          gz(t, collection()),
		"a short geoid":     gz(t, collection(feature("25001", "Provincetown", "MA"))),
		"a state elsewhere": gz(t, collection(feature("3600100000", "Albany", "NY"))),
		"no name":           gz(t, collection(feature("2500155500", " ", "MA"))),
		"a geoid twice":     gz(t, collection(feature("2500155500", "Provincetown", "MA"), feature("2500155500", "Provincetown", "MA"))),
		"no geometry":       gz(t, collection(`{"type":"Feature","properties":{"geoid":"2500155500","name":"Provincetown","state":"MA"},"geometry":null}`)),
		"a point":           gz(t, collection(`{"type":"Feature","properties":{"geoid":"2500155500","name":"Provincetown","state":"MA"},"geometry":{"type":"Point","coordinates":[-70.2,42.0]}}`)),
		"a line":            gz(t, collection(`{"type":"Feature","properties":{"geoid":"2500155500","name":"Provincetown","state":"MA"},"geometry":{"type":"LineString","coordinates":[[-70.2,42.0],[-70.1,42.0]]}}`)),
	}
	for name, data := range cases {
		fsys := fstest.MapFS{"towns.geojson.gz": {Data: data}}
		if _, err := towns.Read(fsys, "towns.geojson.gz"); err == nil {
			t.Errorf("%s: Read accepted the file", name)
		} else if (name == "a point" || name == "a line") && !strings.Contains(err.Error(), "2500155500") {
			t.Errorf("%s: the error does not name the geoid: %v", name, err)
		}
		if _, err := towns.Sync(context.Background(), nil, fsys, "towns.geojson.gz"); err == nil {
			t.Errorf("%s: Sync accepted the file", name)
		}
	}
	if _, err := towns.Read(fstest.MapFS{}, "missing.geojson.gz"); err == nil {
		t.Error("Read accepted a missing file")
	}
	good := fstest.MapFS{"one.geojson.gz": {Data: gz(t, collection(feature("2500155500", "Provincetown", "MA")))}}
	if f, err := towns.Read(good, "one.geojson.gz"); err != nil || len(f.Towns) != 1 || f.Towns[0].Name != "Provincetown" {
		t.Fatalf("Read of one good town: %+v %v", f, err)
	}
}

// ReadPair and SyncPair refuse missing, invalid, or mismatched town and display files.
func TestReadPairRefusesMismatch(t *testing.T) {
	base := gz(t, collection(feature("2500155500", "Provincetown", "MA")))
	cases := map[string]fstest.MapFS{
		"missing display": {
			"geom.geojson.gz": {Data: base},
		},
		"bad display": {
			"geom.geojson.gz":    {Data: base},
			"display.geojson.gz": {Data: []byte("not gzip")},
		},
		"count mismatch": {
			"geom.geojson.gz":    {Data: base},
			"display.geojson.gz": {Data: gz(t, collection(feature("2500155500", "Provincetown", "MA"), feature("2500170605", "Truro", "MA")))},
		},
		"geoid mismatch": {
			"geom.geojson.gz":    {Data: base},
			"display.geojson.gz": {Data: gz(t, collection(feature("2500170605", "Provincetown", "MA")))},
		},
		"name mismatch": {
			"geom.geojson.gz":    {Data: base},
			"display.geojson.gz": {Data: gz(t, collection(feature("2500155500", "Truro", "MA")))},
		},
		"state mismatch": {
			"geom.geojson.gz":    {Data: base},
			"display.geojson.gz": {Data: gz(t, collection(feature("2500155500", "Provincetown", "ME")))},
		},
	}
	for name, fsys := range cases {
		if _, err := towns.ReadPair(fsys, "geom.geojson.gz", "display.geojson.gz"); err == nil {
			t.Errorf("%s: ReadPair accepted bad pair", name)
		}
		if _, err := towns.SyncPair(context.Background(), nil, fsys, "geom.geojson.gz", "display.geojson.gz"); err == nil {
			t.Errorf("%s: SyncPair accepted bad pair", name)
		}
	}
	if _, err := towns.ReadPair(fstest.MapFS{}, "missing.geojson.gz", "display.geojson.gz"); err == nil {
		t.Error("ReadPair accepted missing geom file")
	}
}
