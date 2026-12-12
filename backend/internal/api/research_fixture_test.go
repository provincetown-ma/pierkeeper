package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// TestWellfleetFixtureMatchesSchemaAndOpenAPI validates the Wellfleet example submission
// fixture against both openapi/research-submission-v1.schema.json and the generated
// OpenAPI ResearchSubmissionInput struct.
func TestWellfleetFixtureMatchesSchemaAndOpenAPI(t *testing.T) {
	schemaRaw, err := os.ReadFile(filepath.Join("..", "..", "..", "openapi", "research-submission-v1.schema.json"))
	if err != nil {
		t.Fatalf("read JSON schema: %v", err)
	}
	var rootSchema map[string]any
	if err := json.Unmarshal(schemaRaw, &rootSchema); err != nil {
		t.Fatalf("parse JSON schema: %v", err)
	}

	fixtureRaw, err := os.ReadFile(filepath.Join("..", "authorityfacts", "testdata", "wellfleet-submission-v1.json"))
	if err != nil {
		t.Fatalf("read Wellfleet fixture: %v", err)
	}

	// 1. Validate strictly against openapi/research-submission-v1.schema.json.
	var fixtureAny any
	dec := json.NewDecoder(bytes.NewReader(fixtureRaw))
	dec.UseNumber()
	if err := dec.Decode(&fixtureAny); err != nil {
		t.Fatalf("decode Wellfleet fixture: %v", err)
	}
	if err := validateJSONSchema(rootSchema, rootSchema, fixtureAny, "$"); err != nil {
		t.Fatalf("Wellfleet fixture failed JSON schema validation: %v", err)
	}

	// Confirm the schema validator catches violations (unknown properties, bad UUID, bad rate).
	invalidFixtures := []string{
		`{"unknownField": true}`,
		`{"confirmedFactIds": ["not-a-uuid"]}`,
		`{"proposedFacts": [{"fieldKey": "moorings.seasonal_fee", "value": {"amount_cents": -5, "period": "season", "basis": "per_vessel"}, "sourceUrl": "https://wellfleet-ma.gov"}]}`,
		`{"proposedFacts": [{"fieldKey": "BadKey", "value": "x", "sourceUrl": "https://wellfleet-ma.gov"}]}`,
	}
	for i, bad := range invalidFixtures {
		var badAny any
		d := json.NewDecoder(strings.NewReader(bad))
		d.UseNumber()
		if err := d.Decode(&badAny); err != nil {
			t.Fatal(err)
		}
		if err := validateJSONSchema(rootSchema, rootSchema, badAny, "$"); err == nil {
			t.Fatalf("invalid fixture %d unexpectedly passed schema validation: %s", i, bad)
		}
	}

	// 2. Validate strictly against the generated OpenAPI struct (ResearchSubmissionInput).
	var req ResearchSubmissionInput
	strict := json.NewDecoder(bytes.NewReader(fixtureRaw))
	strict.DisallowUnknownFields()
	if err := strict.Decode(&req); err != nil {
		t.Fatalf("Wellfleet fixture failed ResearchSubmissionInput decode: %v", err)
	}
	if req.ProposedFacts == nil || len(*req.ProposedFacts) < 15 {
		t.Fatalf("expected >= 15 proposedFacts in Wellfleet fixture, got %v", req.ProposedFacts)
	}
}

func validateJSONSchema(root, schema map[string]any, val any, path string) error {
	if ref, ok := schema["$ref"].(string); ok {
		resolved, err := resolveSchemaRef(root, ref)
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		return validateJSONSchema(root, resolved, val, path)
	}

	if oneOf, ok := schema["oneOf"].([]any); ok {
		matches := 0
		for _, sub := range oneOf {
			subMap, ok := sub.(map[string]any)
			if !ok {
				continue
			}
			if err := validateJSONSchema(root, subMap, val, path); err == nil {
				matches++
			}
		}
		if matches != 1 {
			return fmt.Errorf("%s: matched %d oneOf branches, want 1", path, matches)
		}
	}

	if rawType, ok := schema["type"]; ok {
		if !matchesSchemaType(rawType, val) {
			return fmt.Errorf("%s: value %T does not match type %v", path, val, rawType)
		}
	}

	if val == nil {
		return nil
	}

	if enumVals, ok := schema["enum"].([]any); ok {
		if !slices.Contains(enumVals, val) {
			return fmt.Errorf("%s: %v not in enum %v", path, val, enumVals)
		}
	}

	switch x := val.(type) {
	case string:
		if minLen, ok := schemaNumber(schema, "minLength"); ok && float64(len([]rune(x))) < minLen {
			return fmt.Errorf("%s: length < %v", path, minLen)
		}
		if maxLen, ok := schemaNumber(schema, "maxLength"); ok && float64(len([]rune(x))) > maxLen {
			return fmt.Errorf("%s: length > %v", path, maxLen)
		}
		if pat, ok := schema["pattern"].(string); ok {
			re := regexp.MustCompile(pat)
			if !re.MatchString(x) {
				return fmt.Errorf("%s: %q does not match pattern %q", path, x, pat)
			}
		}
		if format, ok := schema["format"].(string); ok {
			switch format {
			case "uuid":
				if _, err := uuid.Parse(x); err != nil {
					return fmt.Errorf("%s: invalid uuid %q", path, x)
				}
			case "date-time":
				if _, err := time.Parse(time.RFC3339, x); err != nil {
					return fmt.Errorf("%s: invalid date-time %q", path, x)
				}
			case "uri":
				u, err := url.Parse(x)
				if err != nil || u.Scheme == "" || u.Host == "" {
					return fmt.Errorf("%s: invalid uri %q", path, x)
				}
			}
		}

	case json.Number:
		f, err := x.Float64()
		if err != nil {
			return fmt.Errorf("%s: invalid number %q", path, x)
		}
		if minVal, ok := schemaNumber(schema, "minimum"); ok && f < minVal {
			return fmt.Errorf("%s: %v < minimum %v", path, f, minVal)
		}
		if maxVal, ok := schemaNumber(schema, "maximum"); ok && f > maxVal {
			return fmt.Errorf("%s: %v > maximum %v", path, f, maxVal)
		}
		if exMin, ok := schemaNumber(schema, "exclusiveMinimum"); ok && f <= exMin {
			return fmt.Errorf("%s: %v <= exclusiveMinimum %v", path, f, exMin)
		}

	case []any:
		if itemSchema, ok := schema["items"].(map[string]any); ok {
			for i, item := range x {
				if err := validateJSONSchema(root, itemSchema, item, fmt.Sprintf("%s[%d]", path, i)); err != nil {
					return err
				}
			}
		}

	case map[string]any:
		if reqs, ok := schema["required"].([]any); ok {
			for _, r := range reqs {
				rk, _ := r.(string)
				if _, exists := x[rk]; !exists {
					return fmt.Errorf("%s: missing required field %q", path, rk)
				}
			}
		}
		props, _ := schema["properties"].(map[string]any)
		disallowExtra, _ := schema["additionalProperties"].(bool)
		hasAddlFlag := false
		if _, exists := schema["additionalProperties"]; exists {
			hasAddlFlag = true
		}
		for k, v := range x {
			if propSchema, ok := props[k].(map[string]any); ok {
				if err := validateJSONSchema(root, propSchema, v, path+"."+k); err != nil {
					return err
				}
			} else if hasAddlFlag && !disallowExtra {
				return fmt.Errorf("%s: unknown property %q", path, k)
			}
		}
	}

	return nil
}

func resolveSchemaRef(root map[string]any, ref string) (map[string]any, error) {
	if !strings.HasPrefix(ref, "#/$defs/") {
		return nil, fmt.Errorf("unsupported $ref %q", ref)
	}
	name := strings.TrimPrefix(ref, "#/$defs/")
	defs, _ := root["$defs"].(map[string]any)
	target, ok := defs[name].(map[string]any)
	if !ok {
		return nil, fmt.Errorf("missing $def %q", name)
	}
	return target, nil
}

func matchesSchemaType(rawType, val any) bool {
	var allowed []string
	switch t := rawType.(type) {
	case string:
		allowed = []string{t}
	case []any:
		for _, item := range t {
			if s, ok := item.(string); ok {
				allowed = append(allowed, s)
			}
		}
	}
	for _, typ := range allowed {
		switch typ {
		case "null":
			if val == nil {
				return true
			}
		case "object":
			if _, ok := val.(map[string]any); ok {
				return true
			}
		case "array":
			if _, ok := val.([]any); ok {
				return true
			}
		case "string":
			if _, ok := val.(string); ok {
				return true
			}
		case "boolean":
			if _, ok := val.(bool); ok {
				return true
			}
		case "number":
			if _, ok := val.(json.Number); ok {
				return true
			}
		case "integer":
			if n, ok := val.(json.Number); ok {
				if _, err := n.Int64(); err == nil {
					return true
				}
			}
		}
	}
	return false
}

func schemaNumber(schema map[string]any, key string) (float64, bool) {
	v, ok := schema[key]
	if !ok {
		return 0, false
	}
	switch n := v.(type) {
	case float64:
		return n, true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	default:
		return 0, false
	}
}
