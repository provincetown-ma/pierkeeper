package authorityfacts

import (
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"
)

func TestValidateFieldInput(t *testing.T) {
	unit := " USD "
	in := ProposeFieldInput{
		Key:        " moorings.guest_fee ",
		Label:      " Guest mooring fee ",
		GroupKey:   "moorings",
		ValueType:  "rate",
		Unit:       &unit,
		IsPublic:   true,
		Comparable: true,
	}
	if err := ValidateFieldInput(&in); err != nil {
		t.Fatalf("valid field input rejected: %v", err)
	}
	if in.Key != "moorings.guest_fee" || in.Label != "Guest mooring fee" || in.Unit == nil || *in.Unit != "USD" {
		t.Fatalf("unexpected normalization: %+v", in)
	}

	emptyUnit := "   "
	in.Unit = &emptyUnit
	if err := ValidateFieldInput(&in); err != nil {
		t.Fatalf("blank unit should normalize to nil: %v", err)
	}
	if in.Unit != nil {
		t.Fatalf("expected nil unit, got %q", *in.Unit)
	}

	longUnit := strings.Repeat("u", MaxUnitLength+1)
	badCases := []struct {
		name string
		mod  func(*ProposeFieldInput)
	}{
		{"invalid group", func(p *ProposeFieldInput) { p.GroupKey = "other" }},
		{"uppercase key", func(p *ProposeFieldInput) { p.Key = "moorings.BadKey" }},
		{"prefix mismatch", func(p *ProposeFieldInput) { p.Key = "slips.guest_fee" }},
		{"empty label", func(p *ProposeFieldInput) { p.Label = "   " }},
		{"long label", func(p *ProposeFieldInput) { p.Label = strings.Repeat("a", MaxLabelLength+1) }},
		{"invalid valueType", func(p *ProposeFieldInput) { p.ValueType = "currency" }},
		{"long unit", func(p *ProposeFieldInput) { p.Unit = &longUnit }},
	}
	for _, tc := range badCases {
		t.Run(tc.name, func(t *testing.T) {
			cp := ProposeFieldInput{
				Key: "moorings.guest_fee", Label: "Guest fee", GroupKey: "moorings", ValueType: "rate",
			}
			tc.mod(&cp)
			err := ValidateFieldInput(&cp)
			var ref *Refusal
			if !errors.As(err, &ref) {
				t.Fatalf("expected Refusal, got %v", err)
			}
		})
	}
}

func TestValidateValueAllTypes(t *testing.T) {
	t.Run("text", func(t *testing.T) {
		got, err := ValidateValue("moorings.how_to_get", TypeText, json.RawMessage(`"  Apply online  "`))
		if err != nil || string(got) != `"Apply online"` {
			t.Fatalf("got=%s err=%v", got, err)
		}
		for _, badVal := range []string{`""`, `"   "`, `123`, `true`, `null`, `"` + strings.Repeat("x", MaxTextLength+1) + `"`} {
			if _, err := ValidateValue("moorings.how_to_get", TypeText, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid text %s", badVal)
			}
		}
	})

	t.Run("link", func(t *testing.T) {
		got, err := ValidateValue("links.forms", TypeLink, json.RawMessage(`" https://town.gov/forms "`))
		if err != nil || string(got) != `"https://town.gov/forms"` {
			t.Fatalf("got=%s err=%v", got, err)
		}
		for _, okURL := range []string{
			`"https://town.gov/c/o/harbor"`,
			`"https://town.gov/contact:harbor"`,
		} {
			if _, err := ValidateValue("office.harbor_page", TypeLink, json.RawMessage(okURL)); err != nil {
				t.Fatalf("rejected valid office link %s: %v", okURL, err)
			}
		}
		for _, badVal := range []string{
			`"ftp://town.gov"`,
			`"javascript:alert(1)"`,
			`"https://"`,
			`"https://:80"`,
			`"https://user:pass@town.gov"`,
			`"https://town.gov@evil.com"`,
			`"https://127.0.0.1/admin"`,
			`"https://[::1]/admin"`,
			`"https://town.gov/a b"`,
			"\"https://town.gov/a\u00a0b\"",
			`123`,
		} {
			if _, err := ValidateValue("links.forms", TypeLink, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid link %s", badVal)
			}
		}
	})

	t.Run("phone", func(t *testing.T) {
		got, err := ValidateValue("office.phone", TypePhone, json.RawMessage(`"(508) 555-0142"`))
		if err != nil || string(got) != `"+15085550142"` {
			t.Fatalf("got=%s err=%v", got, err)
		}
		// Extensions are rejected by phone.Normalize (not misclassified as mobile markers).
		for _, extPhone := range []string{`"508-555-0142 x102"`, `"508-555-0142 ext. 4"`} {
			_, err := ValidateValue("office.phone", TypePhone, json.RawMessage(extPhone))
			if err == nil || strings.Contains(err.Error(), "mobile") {
				t.Fatalf("phone with extension %s: got err=%v", extPhone, err)
			}
		}
		for _, badVal := range []string{`""`, `"555-0142"`, `123`, `"not-a-phone"`} {
			if _, err := ValidateValue("office.phone", TypePhone, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid phone %s", badVal)
			}
		}
	})

	t.Run("email", func(t *testing.T) {
		got, err := ValidateValue("custom.contact_email", TypeEmail, json.RawMessage(`"  Moorings@Town.Gov  "`))
		if err != nil || string(got) != `"moorings@town.gov"` {
			t.Fatalf("got=%s err=%v", got, err)
		}
		for _, badVal := range []string{`"Harbor <harbor@town.gov>"`, `"<harbor@town.gov>"`, `"bad-email"`, `"a@localhost"`, `123`} {
			if _, err := ValidateValue("custom.contact_email", TypeEmail, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid email %s", badVal)
			}
		}
	})

	t.Run("boolean", func(t *testing.T) {
		got, err := ValidateValue("moorings.waitlist", TypeBoolean, json.RawMessage(`true`))
		if err != nil || string(got) != `true` {
			t.Fatalf("got=%s err=%v", got, err)
		}
		for _, badVal := range []string{`"true"`, `1`, `null`, `{}`} {
			if _, err := ValidateValue("moorings.waitlist", TypeBoolean, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid boolean %s", badVal)
			}
		}
	})

	t.Run("number", func(t *testing.T) {
		got, err := ValidateValue("moorings.depth_ft", TypeNumber, json.RawMessage(`12.5`))
		if err != nil || string(got) != `12.5` {
			t.Fatalf("got=%s err=%v", got, err)
		}
		for _, badVal := range []string{`"12.5"`, `true`, `null`, `12 34`} {
			if _, err := ValidateValue("moorings.depth_ft", TypeNumber, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid number %s", badVal)
			}
		}
	})

	t.Run("date_range", func(t *testing.T) {
		for _, okVal := range []string{
			`{"start":"2026-05-01","end":"2026-10-31"}`,
			`{"start":"05-01","end":"10-31"}`,
			`{"start":"02-29","end":"03-01"}`,
		} {
			if _, err := ValidateValue("transient.season", TypeDateRange, json.RawMessage(okVal)); err != nil {
				t.Fatalf("rejected valid date_range %s: %v", okVal, err)
			}
		}
		for _, badVal := range []string{
			`{"start":"2026-10-31","end":"2026-05-01"}`,
			`{"start":"10-31","end":"05-01"}`,
			`{"start":"2026-05-01","end":"10-31"}`,
			`{"start":"02-30","end":"03-01"}`,
			`{"start":"05-01"}`,
			`{"start":"05-01","end":"10-31","extra":1}`,
			`"2026-05-01"`,
		} {
			if _, err := ValidateValue("transient.season", TypeDateRange, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid date_range %s", badVal)
			}
		}
	})

	t.Run("rate", func(t *testing.T) {
		okRate := `{"amount_cents":20000,"period":"season","basis":"per_vessel","base_length_ft":20,"overage_cents_per_ft":1500,"minimum_cents":15000}`
		got, err := ValidateValue("moorings.seasonal_fee", TypeRate, json.RawMessage(okRate))
		if err != nil {
			t.Fatalf("rejected valid rate: %v", err)
		}
		var parsed RateValue
		if err := json.Unmarshal(got, &parsed); err != nil || parsed.AmountCents != 20000 || *parsed.BaseLengthFt != 20 {
			t.Fatalf("unexpected rate roundtrip: %s (%v)", got, err)
		}

		for _, badVal := range []string{
			`{"amount_cents":-1,"period":"season","basis":"per_vessel"}`,
			`{"amount_cents":12.5,"period":"season","basis":"per_vessel"}`,
			`{"period":"season","basis":"per_vessel"}`,
			`{"amount_cents":100,"period":"decade","basis":"per_vessel"}`,
			`{"amount_cents":100,"period":"season","basis":"per_pound"}`,
			`{"amount_cents":100,"period":"season","basis":"per_vessel","base_length_ft":20}`,
			`{"amount_cents":100,"period":"season","basis":"per_vessel","overage_cents_per_ft":500}`,
			`{"amount_cents":100,"period":"season","basis":"per_vessel","base_length_ft":0,"overage_cents_per_ft":500}`,
			`{"amount_cents":100,"period":"season","basis":"per_vessel","base_length_ft":20,"overage_cents_per_ft":-5}`,
			`{"amount_cents":100,"period":"season","basis":"per_vessel","minimum_cents":-1}`,
			`{"amount_cents":100,"period":"season","basis":"per_vessel","unknown":1}`,
		} {
			if _, err := ValidateValue("moorings.seasonal_fee", TypeRate, json.RawMessage(badVal)); err == nil {
				t.Fatalf("accepted invalid rate %s", badVal)
			}
		}
	})
}

func TestPersonalDataRules(t *testing.T) {
	// Generic department office emails pass.
	for _, okEmail := range []string{
		"harbormaster@provincetown-ma.gov",
		"harbor@town.ma.us",
		"marine@falmouthma.gov",
		"moorings@chatham-ma.gov",
		"office@wellfleet-ma.gov",
		"clerk@truro-ma.gov",
		"info@edgartown-ma.us",
		"harbor.office@nantucket-ma.gov",
		"town-clerk@plymouth-ma.gov",
	} {
		if _, err := ValidateValue("office.email", TypeEmail, json.RawMessage(`"`+okEmail+`"`)); err != nil {
			t.Fatalf("valid office email %q rejected: %v", okEmail, err)
		}
	}

	// Consumer webmail (exact + subdomains), plus-addressing, personal names, and display-name syntax fail.
	for _, badEmail := range []string{
		"harbormaster@gmail.com",
		"harbormaster@mail.gmail.com",
		"harbor@mx.yahoo.com",
		"harbor@yahoo.com",
		"harbor@hotmail.com",
		"harbor@outlook.com",
		"harbor@aol.com",
		"harbor@icloud.com",
		"harbor@proton.me",
		"john.smith+harbor@town.gov",
		"harbor+john@town.gov",
		"joe.harbor@town.gov",
		"johnharbor@town.gov",
		"harborjoe@town.gov",
		"jsmith@provincetown-ma.gov",
		"john.doe@provincetown-ma.gov",
		"pete@provincetown-ma.gov",
		"Harbormaster <harbor@provincetown-ma.gov>",
	} {
		if _, err := ValidateValue("office.email", TypeEmail, json.RawMessage(`"`+badEmail+`"`)); err == nil {
			t.Fatalf("personal/webmail office email %q was accepted", badEmail)
		}
	}

	// Person titles, contact prefixes, and display-name emails refused in office.* fields.
	for _, badText := range []string{
		"Mr. John Smith, Pier 1",
		"Mr.\u00a0Smith",
		"Mrs. Jane Doe",
		"Ms. Smith",
		"Ms.Smith",
		"Dr. Jones",
		"Dr. Smith",
		"Dr. Jane Doe",
		"Capt. Ahab",
		"Capt.Ahab",
		"[Capt. Bob]",
		"Captain John Smith",
		"Chief Harbor Officer",
		"Attn: Jane Doe, 260 Commercial St",
		"-Attn: Bob",
		"Attn : Bob",
		"C/O John Smith",
		"Contact: Bob Miller",
		"Jane Doe <jane@town.gov>",
	} {
		raw, _ := json.Marshal(badText)
		if _, err := ValidateValue("office.address", TypeText, raw); err == nil {
			t.Fatalf("office.address accepted personal marker %q", badText)
		}
	}

	// Legitimate office addresses (including "Harbor Dr." and "Dr Suite 2") pass.
	for _, okText := range []string{
		"260 Commercial St, Provincetown, MA 02657",
		"123 Harbor Dr., Suite 2, Falmouth, MA",
		"123 Harbor Dr Suite 2",
		"123 Harbor Dr. Suite 2",
	} {
		if _, err := ValidateValue("office.address", TypeText, json.RawMessage(`"`+okText+`"`)); err != nil {
			t.Fatalf("valid office.address %q rejected: %v", okText, err)
		}
	}

	// Raw office.phone refuses mobile/personal markers before E.164 normalization.
	for _, badPhone := range []string{
		"508-555-0142 cell",
		"508-555-0142 (mobile)",
		"sms: 508-555-0142",
		"508-555-0142 text",
		"508-555-0142 txt",
		"508-555-0142 personal",
		"508-555-0142 (c)",
		"508-555-0142 [c]",
		"c: 508-555-0142",
		"c. 508-555-0142",
		"\u00a0c: 508-555-0142",
		"m: 508-555-0142",
		"m. 508-555-0142",
		"Capt. 508-555-0142",
	} {
		raw, _ := json.Marshal(badPhone)
		if _, err := ValidateValue("office.phone", TypePhone, raw); err == nil {
			t.Fatalf("office.phone accepted mobile/personal marker %q", badPhone)
		}
	}
}

func TestQualifiersCanonicalization(t *testing.T) {
	_, jsonA, keyA, err := ParseAndCanonicalizeQualifiers(json.RawMessage(`{"use":"recreational","residency":"resident","min_length_ft":20.0,"location":"  Town Pier  "}`))
	if err != nil {
		t.Fatalf("canonicalize A: %v", err)
	}
	_, jsonB, keyB, err := ParseAndCanonicalizeQualifiers(json.RawMessage(`{"location":"town pier","min_length_ft":20,"residency":"resident","use":"recreational"}`))
	if err != nil {
		t.Fatalf("canonicalize B: %v", err)
	}
	if keyA != keyB {
		t.Fatalf("qualifier keys differ: %q vs %q", keyA, keyB)
	}
	if string(jsonA) == "" || string(jsonB) == "" {
		t.Fatal("expected non-empty canonical JSON")
	}

	_, emptyJSON, emptyKey, err := ParseAndCanonicalizeQualifiers(nil)
	if err != nil || emptyKey != "" || string(emptyJSON) != `{}` {
		t.Fatalf("empty qualifiers = (%s, %q, %v)", emptyJSON, emptyKey, err)
	}

	for _, badQ := range []string{
		`[]`,
		`{"unknown":"x"}`,
		`{"residency":"tourist"}`,
		`{"vessel_type":"yacht"}`,
		`{"use":"racing"}`,
		`{"min_length_ft":0}`,
		`{"max_length_ft":-5}`,
		`{"min_length_ft":30,"max_length_ft":20}`,
		`{"location":"` + strings.Repeat("a", MaxLocationLength+1) + `"}`,
	} {
		if _, _, _, err := ParseAndCanonicalizeQualifiers(json.RawMessage(badQ)); err == nil {
			t.Fatalf("accepted invalid qualifiers %s", badQ)
		}
	}
}

func TestValidateSourceAndStates(t *testing.T) {
	linked := "https://town.gov/index"
	conf := 0.9
	u, l, q, err := ValidateSource("https://town.gov/fees", SourceOfficial, &linked, "  Seasonal fee $200  ", &conf)
	if err != nil || u != "https://town.gov/fees" || *l != linked || q != "Seasonal fee $200" {
		t.Fatalf("valid source rejected: %v", err)
	}

	nan := math.NaN()
	tooHigh := 1.2
	tooLow := -0.1
	badLinked := "ftp://bad"
	if _, _, _, err := ValidateSource("ftp://town.gov", SourceOfficial, nil, "", nil); err == nil {
		t.Fatal("accepted ftp source_url")
	}
	if _, _, _, err := ValidateSource("https://town.gov", "wikipedia", nil, "", nil); err == nil {
		t.Fatal("accepted bad source_kind")
	}
	if _, _, _, err := ValidateSource("https://town.gov", SourceOfficial, &badLinked, "", nil); err == nil {
		t.Fatal("accepted bad linked_from_url")
	}
	if _, _, _, err := ValidateSource("https://town.gov", SourceOfficial, nil, strings.Repeat("q", MaxQuoteLength+1), nil); err == nil {
		t.Fatal("accepted quote > 300 chars")
	}
	for _, badConf := range []*float64{&nan, &tooHigh, &tooLow} {
		if _, _, _, err := ValidateSource("https://town.gov", SourceOfficial, nil, "", badConf); err == nil {
			t.Fatal("accepted invalid confidence")
		}
	}

	// Field state machine checks.
	if !CanTransitionFieldState(FieldStateProposed, FieldStateApproved) || !CanTransitionFieldState(FieldStateProposed, FieldStateRejected) {
		t.Fatal("proposed field must transition to approved or rejected")
	}
	if CanTransitionFieldState(FieldStateRejected, FieldStateApproved) || CanTransitionFieldState(FieldStateApproved, FieldStateRejected) {
		t.Fatal("approved/rejected field transitions must be blocked")
	}

	// Fact state machine checks.
	if !CanTransitionFactState(FactStateProposed, FactStateApproved) ||
		!CanTransitionFactState(FactStateProposed, FactStateRejected) ||
		!CanTransitionFactState(FactStateApproved, FactStateSuperseded) ||
		!CanTransitionFactState(FactStateApproved, FactStateRejected) {
		t.Fatal("valid fact transitions rejected")
	}
	if CanTransitionFactState(FactStateRejected, FactStateApproved) ||
		CanTransitionFactState(FactStateSuperseded, FactStateApproved) ||
		CanTransitionFactState(FactStateSuperseded, FactStateRejected) ||
		CanTransitionFactState(FactStateProposed, FactStateSuperseded) {
		t.Fatal("invalid/terminal fact transitions allowed")
	}
}
