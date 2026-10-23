package api

import (
	"strings"
	"testing"
)

func TestPolicyFieldRefusal(t *testing.T) {
	str := func(s string) *string { return &s }
	neg := int64(-1)
	cases := []struct {
		name  string
		in    InsurancePolicyInput
		field string
	}{
		{"empty name", InsurancePolicyInput{}, "insuredName"},
		{"blank name", InsurancePolicyInput{InsuredName: "   "}, "insuredName"},
		{"negative limit", InsurancePolicyInput{InsuredName: "A", LiabilityLimitCents: &neg}, "liabilityLimitCents"},
		{"200 characters", InsurancePolicyInput{InsuredName: "A", VesselName: str(strings.Repeat("é", 200))}, ""},
		{"201 characters", InsurancePolicyInput{InsuredName: "A", VesselName: str(strings.Repeat("é", 201))}, "vesselName"},
		{"valid", InsurancePolicyInput{InsuredName: "A", Provider: str("Acme")}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			msg, field := policyFieldRefusal(c.in)
			if field != c.field || (c.field == "") != (msg == "") {
				t.Fatalf("got %q/%q, want field %q", msg, field, c.field)
			}
		})
	}
}
