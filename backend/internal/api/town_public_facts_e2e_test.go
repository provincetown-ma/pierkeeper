package api_test

import (
	"context"
	"encoding/json"
	"testing"
)

func TestTownPublicFactsE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()

	const poly = `ST_Multi(ST_GeomFromText('POLYGON((-70.1 41.9,-70.0 41.9,-70.0 42.0,-70.1 42.0,-70.1 41.9))', 4326))`
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO towns (geoid, name, state, census_kind, suggested_slug, coastal, hidden, website, geom, display_geom) VALUES
		('2500155500', 'Provincetown', 'MA', 'town', 'provincetown-ma', true, false, 'https://www.provincetown-ma.gov', `+poly+`, `+poly+`),
		('2500174385', 'Wellfleet', 'MA', 'town', 'wellfleet-ma', true, false, 'https://www.wellfleet-ma.gov', `+poly+`, `+poly+`),
		('2500170605', 'Truro', 'MA', 'town', 'truro-ma', true, true, 'https://www.truro-ma.gov', `+poly+`, `+poly+`),
		('2500120000', 'Eastham', 'MA', 'town', 'eastham-ma', true, false, NULL, `+poly+`, `+poly+`)
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `UPDATE tenants SET town_geoid = '2500155500' WHERE id = $1`, e.tenantID); err != nil {
		t.Fatal(err)
	}

	// Add a non-public approved field and a proposed public field to verify strict filtering.
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO authority_fields (key, label, group_key, value_type, is_public, comparable, state, built_in, sort_order) VALUES
		('office.internal_note', 'Internal note', 'office', 'text', false, false, 'approved', false, 5),
		('moorings.pending_field', 'Pending field', 'moorings', 'text', true, false, 'proposed', false, 5)
	`); err != nil {
		t.Fatal(err)
	}

	// Seed approved, proposed, rejected, superseded, non-public, and unsafe-link facts.
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO authority_facts (id, town_geoid, field_key, value, qualifiers, qualifier_key, display_order, source_url, source_kind, quote, last_confirmed_at, state, created_at) VALUES
		-- Customer town Provincetown also has approved public facts that must NOT be returned.
		('22222222-2222-2222-2222-222222222201', '2500155500', 'moorings.application_link', '"https://www.provincetown-ma.gov/apply"', '{}', '', 0, 'https://www.provincetown-ma.gov/harbor', 'official', 'Apply here', '2026-12-01T12:00:00Z', 'approved', '2026-11-01T10:00:00Z'),

		-- Non-customer visible town Wellfleet: multiple groups, display_order overrides sort_order.
		-- Moorings: seasonal_fee (sort_order 70, display_order 1) should come BEFORE application_link (sort_order 20, display_order 5).
		('22222222-2222-2222-2222-222222222202', '2500174385', 'moorings.application_link', '"https://www.wellfleet-ma.gov/apply"', '{}', '', 5, 'https://www.wellfleet-ma.gov/moorings', 'official', 'Mooring application', '2026-11-10T10:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222203', '2500174385', 'moorings.seasonal_fee', '{"amount_cents":10000,"period":"season","basis":"per_vessel"}', '{"residency":"resident"}', 'res=resident', 1, 'https://www.wellfleet-ma.gov/fees', 'official', 'Resident mooring $100', '2026-11-15T12:00:00Z', 'approved', '2026-11-01T11:00:00Z'),
		('22222222-2222-2222-2222-222222222204', '2500174385', 'moorings.seasonal_fee', '{"amount_cents":800,"period":"season","basis":"per_foot"}', '{"residency":"non_resident"}', 'res=non_resident', 2, 'https://www.wellfleet-ma.gov/fees', 'official', 'Non-resident $8/ft', '2026-11-20T08:30:00Z', 'approved', '2026-11-01T12:00:00Z'),
		-- Same display_order (10) -> falls back to sort_order, then created_at.
		('22222222-2222-2222-2222-222222222205', '2500174385', 'slips.waitlist_standings_link', '"https://www.wellfleet-ma.gov/slips-waitlist"', '{}', '', 10, 'https://www.wellfleet-ma.gov/slips', 'official', 'Standings', '2026-11-12T10:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222206', '2500174385', 'transient.booking_link', '"https://dockwa.com/wellfleet"', '{}', '', 0, 'https://dockwa.com/wellfleet', 'vendor_portal', 'Dockwa', '2026-11-18T14:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222207', '2500174385', 'launch_ramp.fee', '{"amount_cents":1500,"period":"once","basis":"per_vessel"}', '{}', '', 0, 'https://www.wellfleet-ma.gov/ramp', 'official', '$15 ramp fee', '2026-11-11T09:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222208', '2500174385', 'office.phone', '"+15085550142"', '{}', '', 0, 'https://www.wellfleet-ma.gov/harbor', 'official', 'Office phone', '2026-11-11T09:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222209', '2500174385', 'office.email', '"harbormaster@wellfleet-ma.gov"', '{}', '', 1, 'https://www.wellfleet-ma.gov/harbor', 'official', 'Office email', '2026-11-11T09:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222210', '2500174385', 'office.hours', '"Mon-Fri 8:00 AM - 4:00 PM"', '{}', '', 2, 'https://www.wellfleet-ma.gov/harbor', 'official', 'Office hours', '2026-11-11T09:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222211', '2500174385', 'office.vhf_channels', '"Ch 9 / Ch 16"', '{}', '', 3, 'https://www.wellfleet-ma.gov/harbor', 'official', 'VHF 9/16', '2026-11-11T09:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222212', '2500174385', 'links.regulations', '"https://www.wellfleet-ma.gov/regs.pdf"', '{}', '', 0, 'https://www.wellfleet-ma.gov/regs.pdf', 'official', 'Regulations', '2026-11-11T09:00:00Z', 'approved', '2026-11-01T10:00:00Z'),

		-- These must NEVER appear AND their newer last_confirmed_at must NOT affect checkedAt:
		('22222222-2222-2222-2222-222222222213', '2500174385', 'office.internal_note', '"Private staff note"', '{}', '', 0, 'https://www.wellfleet-ma.gov/harbor', 'official', 'Internal', '2026-12-05T12:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222214', '2500174385', 'moorings.pending_field', '"Pending field value"', '{}', '', 0, 'https://www.wellfleet-ma.gov/harbor', 'official', 'Pending field', '2026-12-05T12:00:00Z', 'approved', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222215', '2500174385', 'moorings.waitlist', 'true', '{}', '', 0, 'https://www.wellfleet-ma.gov/harbor', 'official', 'Proposed waitlist', '2026-12-06T12:00:00Z', 'proposed', '2026-11-01T10:00:00Z'),
		('22222222-2222-2222-2222-222222222216', '2500174385', 'slips.waitlist', 'false', '{}', '', 0, 'https://www.wellfleet-ma.gov/harbor', 'official', 'Rejected waitlist', '2026-12-07T12:00:00Z', 'rejected', '2026-11-01T10:00:00Z'),
		-- Unsafe link value (e.g. javascript:) inserted directly in DB must not be emitted.
		('22222222-2222-2222-2222-222222222218', '2500174385', 'links.forms', '"javascript:alert(1)"', '{}', '', 1, 'https://www.wellfleet-ma.gov/forms', 'official', 'Bad link', '2026-12-08T12:00:00Z', 'approved', '2026-11-01T10:00:00Z'),

		-- Hidden unlinked town Truro has approved facts, but must still return 404.
		('22222222-2222-2222-2222-222222222219', '2500170605', 'office.phone', '"+15085550199"', '{}', '', 0, 'https://www.truro-ma.gov/harbor', 'official', 'Hidden phone', '2026-11-15T12:00:00Z', 'approved', '2026-11-01T10:00:00Z')
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `
		INSERT INTO authority_facts (id, town_geoid, field_key, value, qualifiers, qualifier_key, display_order, source_url, source_kind, quote, last_confirmed_at, state, superseded_by_fact_id, superseded_at)
		VALUES ('22222222-2222-2222-2222-222222222217', '2500174385', 'transient.season', '{"start":"05-01","end":"10-15"}', '{}', '', 0, 'https://www.wellfleet-ma.gov/transient', 'official', 'Superseded season', '2026-12-09T12:00:00Z', 'superseded', '22222222-2222-2222-2222-222222222206', now())
	`); err != nil {
		t.Fatal(err)
	}

	type publicFact struct {
		ID              string          `json:"id"`
		FieldKey        string          `json:"fieldKey"`
		Label           string          `json:"label"`
		ValueType       string          `json:"valueType"`
		Value           json.RawMessage `json:"value"`
		Summary         *string         `json:"summary"`
		SourceURL       *string         `json:"sourceUrl"`
		LastConfirmedAt *string         `json:"lastConfirmedAt"`
	}
	type publicFactsResp struct {
		IsCustomer bool         `json:"isCustomer"`
		CheckedAt  *string      `json:"checkedAt"`
		Moorings   []publicFact `json:"moorings"`
		Slips      []publicFact `json:"slips"`
		Transient  []publicFact `json:"transient"`
		LaunchRamp []publicFact `json:"launchRamp"`
		Office     []publicFact `json:"office"`
		Links      []publicFact `json:"links"`
	}

	// 1. Works anonymously at both root and under a tenant path.
	anonRoot := e.anon(t, "")
	anonTown := e.anon(t, "ptown")

	// 2. Invalid geoid -> 400 ErrorResponse with field="geoid".
	for _, badGeoid := range []string{"abc", "12345", "250017438a", "25001743850"} {
		var refusal refusalBody
		decodeStatus(t, anonRoot.get("/api/v1/towns/"+badGeoid+"/facts"), 400, &refusal)
		if refusal.Field != "geoid" {
			t.Fatalf("bad geoid %q: field=%q, want geoid (msg=%q)", badGeoid, refusal.Field, refusal.Message)
		}
	}

	// 3. Unknown town and hidden unlinked town -> 404.
	var notFound refusalBody
	decodeStatus(t, anonRoot.get("/api/v1/towns/9999999999/facts"), 404, &notFound)
	decodeStatus(t, anonRoot.get("/api/v1/towns/2500170605/facts"), 404, &notFound)

	// 4. Customer town -> isCustomer=true, checkedAt=null, empty arrays, Cache-Control header.
	custRes := anonRoot.get("/api/v1/towns/2500155500/facts")
	if gotCC := custRes.Header.Get("Cache-Control"); gotCC != "private, max-age=60" {
		t.Fatalf("customer Cache-Control = %q, want %q", gotCC, "private, max-age=60")
	}
	var custBody publicFactsResp
	decodeStatus(t, custRes, 200, &custBody)
	if !custBody.IsCustomer || custBody.CheckedAt != nil ||
		len(custBody.Moorings) != 0 || len(custBody.Slips) != 0 || len(custBody.Transient) != 0 ||
		len(custBody.LaunchRamp) != 0 || len(custBody.Office) != 0 || len(custBody.Links) != 0 {
		t.Fatalf("customer facts = %+v, want isCustomer=true checkedAt=nil and all empty", custBody)
	}

	// 5. Non-customer visible town with no facts -> isCustomer=false, checkedAt=null, empty arrays.
	var emptyBody publicFactsResp
	decodeStatus(t, anonTown.get("/api/v1/towns/2500120000/facts"), 200, &emptyBody)
	if emptyBody.IsCustomer || emptyBody.CheckedAt != nil || len(emptyBody.Moorings) != 0 {
		t.Fatalf("empty town = %+v", emptyBody)
	}

	// 6. Non-customer visible town with mixed facts -> strict filtering, display_order, rate summaries, checkedAt.
	wfRes := anonRoot.get("/api/v1/towns/2500174385/facts")
	if gotCC := wfRes.Header.Get("Cache-Control"); gotCC != "private, max-age=60" {
		t.Fatalf("wellfleet Cache-Control = %q, want %q", gotCC, "private, max-age=60")
	}
	var wf publicFactsResp
	decodeStatus(t, wfRes, 200, &wf)
	if wf.IsCustomer {
		t.Fatal("wellfleet isCustomer = true, want false")
	}
	if wf.CheckedAt == nil || *wf.CheckedAt != "2026-11-20T08:30:00Z" {
		t.Fatalf("wellfleet checkedAt = %v, want 2026-11-20T08:30:00Z", wf.CheckedAt)
	}

	// Verify Moorings order (display_order 1, 2, 5) and rate summaries.
	if len(wf.Moorings) != 3 {
		t.Fatalf("wellfleet moorings len = %d, want 3: %+v", len(wf.Moorings), wf.Moorings)
	}
	if wf.Moorings[0].FieldKey != "moorings.seasonal_fee" || wf.Moorings[0].Summary == nil || *wf.Moorings[0].Summary != "Seasonal mooring from $100" {
		t.Fatalf("moorings[0] = %+v", wf.Moorings[0])
	}
	if wf.Moorings[1].FieldKey != "moorings.seasonal_fee" || wf.Moorings[1].Summary == nil || *wf.Moorings[1].Summary != "Seasonal mooring from $8/ft" {
		t.Fatalf("moorings[1] = %+v", wf.Moorings[1])
	}
	if wf.Moorings[2].FieldKey != "moorings.application_link" || wf.Moorings[2].Label != "Mooring application" {
		t.Fatalf("moorings[2] = %+v", wf.Moorings[2])
	}

	if len(wf.Slips) != 1 || wf.Slips[0].Label != "Slip waitlist standings" {
		t.Fatalf("slips = %+v", wf.Slips)
	}
	if len(wf.Transient) != 1 || wf.Transient[0].Label != "Reserve a transient berth" {
		t.Fatalf("transient = %+v", wf.Transient)
	}
	if len(wf.LaunchRamp) != 1 || wf.LaunchRamp[0].Summary == nil || *wf.LaunchRamp[0].Summary != "Launch ramp from $15" {
		t.Fatalf("launchRamp = %+v", wf.LaunchRamp)
	}
	if len(wf.Office) != 4 {
		t.Fatalf("office len = %d (internal_note must be excluded): %+v", len(wf.Office), wf.Office)
	}
	if len(wf.Links) != 1 || wf.Links[0].FieldKey != "links.regulations" {
		t.Fatalf("links = %+v (unsafe javascript: link must be excluded)", wf.Links)
	}
}
