package finance

import (
	"testing"

	"github.com/google/uuid"
)

// stripeExcludableMethods are the values Stripe accepts in a Checkout Session's
// excluded_payment_method_types (API 2026-09-30.endive). "link" is deliberately absent:
// Stripe rejects it there.
var stripeExcludableMethods = map[string]bool{
	"acss_debit": true, "affirm": true, "afterpay_clearpay": true, "alipay": true, "alma": true,
	"amazon_pay": true, "au_becs_debit": true, "bacs_debit": true, "bancontact": true,
	"billie": true, "blik": true, "boleto": true, "card": true, "cashapp": true, "crypto": true,
	"customer_balance": true, "eps": true, "fpx": true, "giropay": true, "grabpay": true,
	"ideal": true, "kakao_pay": true, "klarna": true, "konbini": true, "kr_card": true,
	"mb_way": true, "mobilepay": true, "multibanco": true, "naver_pay": true,
	"nz_bank_account": true, "oxxo": true, "p24": true, "pay_by_bank": true, "payco": true,
	"paynow": true, "paypal": true, "pix": true, "promptpay": true, "revolut_pay": true,
	"samsung_pay": true, "satispay": true, "sepa_debit": true, "sofort": true, "sunbit": true,
	"swish": true, "twint": true, "us_bank_account": true, "wechat_pay": true, "zip": true,
}

func TestExcludedMethodsFor(t *testing.T) {
	for _, method := range []string{MethodCard, MethodBank} {
		list := excludedMethodsFor(method)
		seen := map[string]bool{}
		for _, m := range list {
			if !stripeExcludableMethods[m] {
				t.Errorf("%s session: %q is not a valid excluded_payment_method_types value", method, m)
			}
			if m == "link" {
				t.Errorf("%s session: link cannot be excluded", method)
			}
			if m == method {
				t.Errorf("%s session must not exclude the chosen method", method)
			}
			if seen[m] {
				t.Errorf("%s session: %q listed twice", method, m)
			}
			seen[m] = true
		}
	}
	card := map[string]bool{}
	for _, m := range excludedMethodsFor(MethodCard) {
		card[m] = true
	}
	if !card[MethodBank] {
		t.Error("a card session must exclude the bank")
	}
	bank := map[string]bool{}
	for _, m := range excludedMethodsFor(MethodBank) {
		bank[m] = true
	}
	if !bank["card"] {
		t.Error("a bank session must exclude card")
	}
	// A bank session excludes everything a card session does, except the bank itself.
	for m := range card {
		if m != MethodBank && !bank[m] {
			t.Errorf("a bank session must exclude %q too", m)
		}
	}
	if len(bank) != len(card) {
		t.Errorf("bank list = card list − us_bank_account + card: got %d vs %d", len(bank), len(card))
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
	bank := checkoutRequest("acct", uuidFrom(1), uuidFrom(2), MethodBank, nil, "s", "c", "e")
	if bank.BankVerificationMethod != "instant" {
		t.Fatalf("bank session verification = %q, want instant", bank.BankVerificationMethod)
	}
	card := checkoutRequest("acct", uuidFrom(1), uuidFrom(2), MethodCard, nil, "s", "c", "e")
	if card.BankVerificationMethod != "" {
		t.Fatalf("card session verification = %q, want none", card.BankVerificationMethod)
	}
}

func uuidFrom(b byte) uuid.UUID { return uuid.UUID{b} }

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
