package finance

import (
	"slices"
	"testing"

	"github.com/google/uuid"
)

// A session offers exactly the chosen method: card (with Link, which pays with a saved card)
// or the bank account. Nothing else may appear, whatever the municipality turns on in its
// own Stripe Dashboard.
func TestAllowedMethodsFor(t *testing.T) {
	if got := allowedMethodsFor(MethodCard); !slices.Equal(got, []string{"card", "link"}) {
		t.Errorf("card session allows %v, want [card link]", got)
	}
	if got := allowedMethodsFor(MethodBank); !slices.Equal(got, []string{"us_bank_account"}) {
		t.Errorf("bank session allows %v, want [us_bank_account]", got)
	}
	if got := checkoutRequest("acct_1", uuid.New(), uuid.New(), MethodBank, nil, 0, "", "", ""); !slices.Equal(got.AllowedPaymentMethodTypes, []string{"us_bank_account"}) {
		t.Errorf("the bank checkout request allows %v", got.AllowedPaymentMethodTypes)
	}
}

func TestNormalizeMethod(t *testing.T) {
	for in, want := range map[string]string{"": MethodCard, "card": MethodCard, "us_bank_account": MethodBank} {
		if got, err := NormalizeMethod(in); err != nil || got != want {
			t.Errorf("NormalizeMethod(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := NormalizeMethod("bank"); err != ErrUnknownMethod {
		t.Errorf("an unknown method must be refused: %v", err)
	}
}

func TestFeeDescription(t *testing.T) {
	if feeDescription(MethodCard) != "Card processing fee" || feeDescription(MethodBank) != "Bank processing fee" {
		t.Fatal("fee descriptions changed")
	}
}

// A bank session asks for instant verification only, so a payer can never complete Checkout
// on an account that microdeposits verify later. The value comes from the stored method
// alone, so a resumed attempt rebuilds the identical request.
func TestCheckoutRequestBankVerification(t *testing.T) {
	bank := checkoutRequest("acct", uuidFrom(1), uuidFrom(2), MethodBank, nil, 0, "s", "c", "e")
	if bank.BankVerificationMethod != "instant" {
		t.Fatalf("bank session verification = %q, want instant", bank.BankVerificationMethod)
	}
	card := checkoutRequest("acct", uuidFrom(1), uuidFrom(2), MethodCard, nil, 0, "s", "c", "e")
	if card.BankVerificationMethod != "" {
		t.Fatalf("card session verification = %q, want none", card.BankVerificationMethod)
	}
}

func uuidFrom(b byte) uuid.UUID { return uuid.UUID{b} }

// API 2026-09-30.endive adds a "rejected" capability state; it fails closed as restricted.

// API 2026-09-30.endive adds a "rejected" capability state; it fails closed as restricted.
func TestNormalizeCapabilityStatusRejected(t *testing.T) {
	for in, want := range map[string]string{
		"active": CapabilityActive, "pending": CapabilityPending, "restricted": CapabilityRestricted,
		"unsupported": CapabilityUnsupported, "rejected": CapabilityRestricted, "": CapabilityUnknown,
		"something_new": CapabilityUnknown,
	} {
		if got := normalizeCapabilityStatus(in); got != want {
			t.Errorf("normalizeCapabilityStatus(%q) = %q, want %q", in, got, want)
		}
	}
}
