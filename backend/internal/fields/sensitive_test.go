package fields

import (
	"errors"
	"strings"
	"testing"
)

func TestValidateCustomFieldName_RejectsSSN(t *testing.T) {
	cases := []struct {
		name  string
		label string
		key   string
	}{
		{"uppercase SSN", "SSN", ""},
		{"lowercase ssn key", "Identifier", "ssn"},
		{"applicant SSN", "Applicant SSN", ""},
		{"dotted S.S.N.", "S.S.N.", ""},
		{"dotted S.S.N no trailing dot", "S.S.N", ""},
		{"SS#", "SS#", ""},
		{"SS #", "SS #", ""},
		{"S.S. #", "S.S. #", ""},
		{"SS number", "SS number", ""},
		{"SS num", "SS num", ""},
		{"SS no.", "SS no.", ""},
		{"SS ID", "SS ID", ""},
		{"Social Security", "Social Security", ""},
		{"Social Security Number", "Social Security Number", ""},
		{"social_security key", "Personal ID", "social_security"},
		{"social-security-number key", "Number", "social-security-number"},
		{"camelCase SocialSecurityNumber", "SocialSecurityNumber", ""},
		{"concatenated socialsecurity", "Field", "socialsecurity"},
		{"ssn_last_4", "SSN last 4", ""},
		{"applicantSSN camelCase", "", "applicantSSN"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateCustomFieldName(tc.label, tc.key)
			if err == nil {
				t.Fatalf("expected SSN rejection for label=%q key=%q", tc.label, tc.key)
			}
			if !errors.Is(err, ErrSensitiveField) {
				t.Fatalf("expected ErrSensitiveField, got %v", err)
			}
			if !strings.Contains(err.Error(), "Social Security") {
				t.Fatalf("expected Social Security message, got %q", err.Error())
			}
		})
	}
}

func TestValidateCustomFieldName_RejectsCreditCard(t *testing.T) {
	cases := []struct {
		name  string
		label string
		key   string
	}{
		{"Credit card", "Credit card", ""},
		{"Credit Card Number", "Credit Card Number", ""},
		{"credit_card key", "Payment", "credit_card"},
		{"credit-card key", "Payment", "credit-card"},
		{"creditcard", "creditcard", ""},
		{"CreditCard camelCase", "CreditCardNumber", ""},
		{"Debit card", "Debit card", ""},
		{"debit_card key", "Method", "debit_card"},
		{"Card number", "Card number", ""},
		{"card_number key", "Number", "card_number"},
		{"cardnumber", "", "cardnumber"},
		{"CVV", "CVV", ""},
		{"CVV2", "CVV2", ""},
		{"CVC", "CVC", ""},
		{"CVC2", "CVC2", ""},
		{"Card security code", "Card security code", ""},
		{"Card verification", "Card verification", ""},
		{"Card verification code", "Card verification code", ""},
		{"Credit/debit card", "Credit/debit card", ""},
		{"Payment card", "Payment card", ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateCustomFieldName(tc.label, tc.key)
			if err == nil {
				t.Fatalf("expected credit card rejection for label=%q key=%q", tc.label, tc.key)
			}
			if !errors.Is(err, ErrSensitiveField) {
				t.Fatalf("expected ErrSensitiveField, got %v", err)
			}
			if !strings.Contains(err.Error(), "credit card") {
				t.Fatalf("expected credit card message, got %q", err.Error())
			}
		})
	}
}

func TestValidateCustomFieldName_AllowsBenignHarborTerms(t *testing.T) {
	allowed := []struct {
		label string
		key   string
	}{
		{"Vessel length", "vessel-length"},
		{"Class", "class"},
		{"Vessel class", "vessel-class"},
		{"Pass number", "pass-number"},
		{"Season pass #", "season-pass"},
		{"Driver's license", "drivers-license"},
		{"State registration", "state-registration"},
		{"Harbor card", "harbor-card"},
		{"Access card", "access-card"},
		{"ID card", "id-card"},
		{"Credit balance", "credit-balance"},
		{"Association name", "association-name"},
		{"Passport number", "passport-number"},
		{"Emergency contact", "emergency-contact"},
		{"Slip number", "slip-number"},
		{"Coast Guard documentation", "uscg-doc"},
		{"SS Minnow", "ss-minnow"},
		{"v1.2 notes", "v1-2-notes"},
		{"Engine make", "engine-make"},
		{"", ""},
	}

	for _, tc := range allowed {
		t.Run(tc.label+"|"+tc.key, func(t *testing.T) {
			if err := ValidateCustomFieldName(tc.label, tc.key); err != nil {
				t.Fatalf("unexpected rejection for label=%q key=%q: %v", tc.label, tc.key, err)
			}
		})
	}
}

func TestInputError(t *testing.T) {
	base := errors.New("bad")
	ie := &InputError{Index: 2, Field: "label", Message: "nope", Err: base}
	if ie.Error() != "nope" {
		t.Fatalf("Error() = %q", ie.Error())
	}
	if !errors.Is(ie, base) {
		t.Fatalf("Unwrap did not match base")
	}
	if ie.FieldPath() != "field.2.label" {
		t.Fatalf("FieldPath() = %q", ie.FieldPath())
	}
}
