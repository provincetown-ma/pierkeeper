package spatial

import "encoding/json"

// Feature / FeatureCollection are minimal GeoJSON containers. Geometry is carried as
// raw JSON (the ST_AsGeoJSON text from Postgres) so we never re-parse it.
type Feature struct {
	Type       string          `json:"type"` // "Feature"
	Geometry   json.RawMessage `json:"geometry"`
	Properties map[string]any  `json:"properties"`
}

type FeatureCollection struct {
	Type     string    `json:"type"` // "FeatureCollection"
	Features []Feature `json:"features"`
}

func newFC() FeatureCollection {
	return FeatureCollection{Type: "FeatureCollection", Features: []Feature{}}
}

// AsMap renders the FeatureCollection into the loosely-typed object the generated API
// response expects (geometry carried as nested JSON objects).
func (fc FeatureCollection) AsMap() map[string]any { return asMap(fc) }

func feat(geomJSON string, props map[string]any) Feature {
	return Feature{Type: "Feature", Geometry: json.RawMessage(geomJSON), Properties: props}
}

// asMap converts any JSON-marshalable value to map[string]any, for the generated
// loosely-typed `object` response fields.
func asMap(v any) map[string]any {
	b, _ := json.Marshal(v)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	return m
}
