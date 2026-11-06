// Package towns holds every New England town (the Census county subdivisions) as platform
// data. scripts/towns/build.sh writes new-england.geojson.gz; the file is committed and
// embedded here. /migrate calls SyncURL after the migrations: an unchanged file does nothing,
// a new file is upserted in one transaction. The import never changes a town's website and
// never deletes a town, so every tenants.town_geoid link stays.
package towns

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

// FileName is the name of the embedded data file.
const FileName = "new-england.geojson.gz"

// Data holds the embedded data file.
//
//go:embed new-england.geojson.gz
var Data embed.FS

const (
	maxJSON  = 64 << 20 // the decompressed file is about 6 MB
	maxTowns = 10000    // New England has about 1,600
)

var geoidRe = regexp.MustCompile(`^[0-9]{10}$`)

var newEngland = map[string]bool{"CT": true, "RI": true, "MA": true, "NH": true, "VT": true, "ME": true}

// Town is one town of the data file.
type Town struct {
	Geoid    string
	Name     string
	State    string
	Geometry json.RawMessage // a GeoJSON Polygon or MultiPolygon in WGS 84
}

// File is a decoded data file and the SHA-256 of its bytes (the compressed file).
type File struct {
	SHA256 string
	Towns  []Town
}

// Read decodes and checks a data file. Each feature needs a 10-digit geoid, a name, a New
// England state and a geometry; a geoid may occur only once.
func Read(fsys fs.FS, name string) (File, error) {
	raw, err := fs.ReadFile(fsys, name)
	if err != nil {
		return File{}, fmt.Errorf("towns: read %s: %w", name, err)
	}
	sum := sha256.Sum256(raw)
	zr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return File{}, fmt.Errorf("towns: %s is not gzip: %w", name, err)
	}
	defer zr.Close()
	var fc struct {
		Type     string `json:"type"`
		Features []struct {
			Properties struct {
				Geoid string `json:"geoid"`
				Name  string `json:"name"`
				State string `json:"state"`
			} `json:"properties"`
			Geometry json.RawMessage `json:"geometry"`
		} `json:"features"`
	}
	if err := json.NewDecoder(io.LimitReader(zr, maxJSON)).Decode(&fc); err != nil {
		return File{}, fmt.Errorf("towns: %s is not GeoJSON: %w", name, err)
	}
	if fc.Type != "FeatureCollection" || len(fc.Features) == 0 {
		return File{}, fmt.Errorf("towns: %s is not a FeatureCollection with towns", name)
	}
	if len(fc.Features) > maxTowns {
		return File{}, fmt.Errorf("towns: %s has %d features; the limit is %d", name, len(fc.Features), maxTowns)
	}
	out := File{SHA256: hex.EncodeToString(sum[:]), Towns: make([]Town, 0, len(fc.Features))}
	seen := make(map[string]bool, len(fc.Features))
	for i, f := range fc.Features {
		p := f.Properties
		switch {
		case !geoidRe.MatchString(p.Geoid):
			return File{}, fmt.Errorf("towns: %s: feature %d: the geoid %q is not 10 digits", name, i, p.Geoid)
		case strings.TrimSpace(p.Name) == "":
			return File{}, fmt.Errorf("towns: %s: feature %d (%s) has no name", name, i, p.Geoid)
		case !newEngland[p.State]:
			return File{}, fmt.Errorf("towns: %s: feature %d (%s): %q is not a New England state", name, i, p.Geoid, p.State)
		case len(f.Geometry) == 0 || string(f.Geometry) == "null":
			return File{}, fmt.Errorf("towns: %s: feature %d (%s) has no geometry", name, i, p.Geoid)
		case seen[p.Geoid]:
			return File{}, fmt.Errorf("towns: %s: the geoid %s occurs twice", name, p.Geoid)
		}
		seen[p.Geoid] = true
		out.Towns = append(out.Towns, Town{Geoid: p.Geoid, Name: p.Name, State: p.State, Geometry: f.Geometry})
	}
	return out, nil
}

// Beginner starts a transaction: *pgx.Conn and *pgxpool.Pool both do.
type Beginner interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

// Result says what Sync did.
type Result struct {
	Changed bool   // true when Sync imported the file; false when the file was imported before
	Towns   int    // the number of towns in the file
	SHA256  string // the SHA-256 of the file
}

// Sync imports a data file. Task 4 adds the database part.
func Sync(ctx context.Context, db Beginner, fsys fs.FS, name string) (Result, error) {
	f, err := Read(fsys, name)
	if err != nil {
		return Result{}, err
	}
	return Result{Towns: len(f.Towns), SHA256: f.SHA256}, nil
}
