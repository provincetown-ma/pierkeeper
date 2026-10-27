package api

import (
	"context"
	"encoding/json"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/jackc/pgx/v5/pgtype"
	"reflect"
	"testing"
	"time"
)

func TestPublicWaitlistProjection(t *testing.T) {
	length, draft := 28.5, 4.25
	count := int32(2)
	row := gen.ListPublicWaitlistRow{Position: 3, VesselLoaFt: &length, VesselDraftFt: &draft, RejectedMooringOffers: &count,
		WaitlistedAt:          pgtype.Timestamptz{Time: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), Valid: true},
		PublicWaitlistDetails: []byte(`{"suppressed":false,"redactedFields":[],"firstName":"Ada","lastName":"Mariner","town":"Example Town","vesselWeightLb":9000,"email":"private@example.test","street":"Secret street","vesselName":"Secret vessel"}`)}
	entry, ok := projectPublicWaitlist(row)
	if !ok {
		t.Fatal("valid entry suppressed")
	}
	raw, _ := json.Marshal(entry)
	var fields map[string]any
	_ = json.Unmarshal(raw, &fields)
	expected := map[string]any{"position": float64(3), "firstName": "Ada", "lastName": "Mariner", "town": "Example Town", "vesselLengthFt": 28.5, "vesselDraftFt": 4.25, "vesselWeightLb": float64(9000), "deferrals": float64(2), "waitlistedAt": "2026-01-02T03:04:05Z"}
	if !reflect.DeepEqual(fields, expected) {
		t.Fatalf("projection: %s", raw)
	}
	row.PublicWaitlistDetails = []byte(`{"suppressed":false,"redactedFields":["firstName","lastName","town","vesselLengthFt","vesselDraftFt","vesselWeightLb","waitlistedAt","deferrals"]}`)
	entry, ok = projectPublicWaitlist(row)
	if !ok {
		t.Fatal("redaction suppressed row")
	}
	raw, _ = json.Marshal(entry)
	_ = json.Unmarshal(raw, &fields)
	for key, value := range fields {
		if key != "position" && value != nil {
			t.Errorf("%s leaked", key)
		}
	}
	row.PublicWaitlistDetails = []byte(`{"suppressed":false,"redactedFields":[]}`)
	row.RejectedMooringOffers = nil
	entry, ok = projectPublicWaitlist(row)
	if !ok || entry.Deferrals != nil || entry.FirstName != nil {
		t.Fatal("unknown fields invented")
	}
	for _, raw := range []string{`{}`, `null`, `{"suppressed":true}`, `{"suppressed":false,"redactedFields":["typo"]}`, `broken`} {
		row.PublicWaitlistDetails = []byte(raw)
		if _, ok := projectPublicWaitlist(row); ok {
			t.Errorf("unsafe policy accepted: %s", raw)
		}
	}
}

func TestPublicWaitlistDisabledWithoutDatabase(t *testing.T) {
	s := &Server{}
	result, err := s.GetPublicWaitlist(context.Background(), GetPublicWaitlistRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := result.(GetPublicWaitlist404Response); !ok {
		t.Fatalf("%T", result)
	}
}
