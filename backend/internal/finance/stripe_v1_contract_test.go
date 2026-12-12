package finance

import (
	"context"
	"net/http"
	"testing"
)

// Accounts v2 does not replace Checkout Sessions or Refunds. This contract test
// guards the v1 calls and connected-account headers across stripe-go upgrades.
func TestStripeV1CheckoutAndRefundContracts(t *testing.T) {
	const accountID = "acct_connected_123"
	provider := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Header.Get("Stripe-Account") != accountID {
			t.Errorf("%s Stripe-Account = %q", r.URL.Path, r.Header.Get("Stripe-Account"))
		}
		if err := r.ParseForm(); err != nil {
			t.Errorf("%s parse form: %v", r.URL.Path, err)
			http.Error(w, "bad form", http.StatusBadRequest)
			return
		}

		switch r.URL.Path {
		case "/v1/checkout/sessions":
			if r.Method != http.MethodPost {
				t.Errorf("create session method = %s", r.Method)
			}
			if got := r.Header.Get("Idempotency-Key"); got != "checkout-attempt-123" && got != "checkout-attempt-bank" && got != "checkout-attempt-platform-fee" {
				t.Errorf("create session idempotency key = %q", got)
			}
			want := map[string]string{
				"adaptive_pricing[enabled]":                     "false",
				"mode":                                          "payment",
				"allowed_payment_method_types[0]":               "card",
				"allowed_payment_method_types[1]":               "link",
				"line_items[0][quantity]":                       "1",
				"line_items[0][price_data][currency]":           "usd",
				"line_items[0][price_data][unit_amount]":        "1250",
				"line_items[0][price_data][product_data][name]": "Annual mooring permit",
				"return_url":                                    "https://town.test/checkout/success",
				"ui_mode":                                       "elements",
				"success_url":                                   "",
				"cancel_url":                                    "",
				"customer_email":                                "boater@example.test",
				"metadata[invoice_id]":                          "invoice-123",
			}
			// API 2026-09-30.endive removed payment_method_types (400) and we narrow with
			// the allowlist, never the old open denylist.
			for _, gone := range []string{"payment_method_types[0]", "excluded_payment_method_types[0]"} {
				if got := r.Form.Get(gone); got != "" {
					t.Errorf("%s must never be sent, got %q", gone, got)
				}
			}
			if r.Header.Get("Idempotency-Key") == "checkout-attempt-bank" {
				// A bank session asks for instant verification only (no microdeposits).
				want = map[string]string{
					"payment_method_options[us_bank_account][verification_method]": "instant",
					"allowed_payment_method_types[0]":                              "us_bank_account",
				}
			} else if got := r.Form.Get("payment_method_options[us_bank_account][verification_method]"); got != "" {
				t.Errorf("a card session sends no bank verification, got %q", got)
			}
			if r.Header.Get("Idempotency-Key") == "checkout-attempt-platform-fee" {
				want["payment_intent_data[application_fee_amount]"] = "100"
			} else if got := r.Form.Get("payment_intent_data[application_fee_amount]"); got != "" {
				t.Errorf("session without platform fee must omit application_fee_amount, got %q", got)
			}
			for key, expected := range want {
				if got := r.Form.Get(key); got != expected {
					t.Errorf("create session %s = %q, want %q", key, got, expected)
				}
			}
			_, _ = w.Write([]byte(`{"id":"cs_123","object":"checkout.session","client_secret":"cs_123_secret_test"}`))

		case "/v1/checkout/sessions/cs_123/expire":
			if r.Method != http.MethodPost {
				t.Errorf("expire session method = %s", r.Method)
			}
			_, _ = w.Write([]byte(`{"id":"cs_123","object":"checkout.session","status":"expired"}`))

		case "/v1/refunds":
			if r.Method != http.MethodPost {
				t.Errorf("refund method = %s", r.Method)
			}
			if got := r.Header.Get("Idempotency-Key"); got != "refund-payment-123" {
				t.Errorf("refund idempotency key = %q", got)
			}
			if got := r.Form.Get("payment_intent"); got != "pi_123" {
				t.Errorf("refund payment_intent = %q", got)
			}
			if got := r.Form.Get("amount"); got != "1250" {
				t.Errorf("refund amount = %q", got)
			}
			if got := r.Form.Get("metadata[paymentId]"); got != "payment-123" {
				t.Errorf("refund payment metadata = %q", got)
			}
			if got := r.Form.Get("metadata[refundAttemptId]"); got != "attempt-123" {
				t.Errorf("refund attempt metadata = %q", got)
			}
			_, _ = w.Write([]byte(`{"id":"re_123","object":"refund","payment_intent":"pi_123","amount":1250,"currency":"usd","status":"succeeded"}`))

		default:
			http.NotFound(w, r)
		}
	})

	session, err := provider.CreateCheckoutSession(context.Background(), CheckoutRequest{
		AccountID:                 accountID,
		Lines:                     []CheckoutLine{{Description: "Annual mooring permit", AmountCents: 1250}},
		AllowedPaymentMethodTypes: allowedMethodsFor(MethodCard),
		IdempotencyKey:            "checkout-attempt-123",
		SuccessURL:                "https://town.test/checkout/success",
		CancelURL:                 "https://town.test/checkout/cancel",
		Email:                     "boater@example.test",
		Metadata:                  map[string]string{"invoice_id": "invoice-123"},
	})
	if err != nil {
		t.Fatalf("CreateCheckoutSession: %v", err)
	}
	if session.ID != "cs_123" || session.ClientSecret != "cs_123_secret_test" {
		t.Fatalf("created session = %+v", session)
	}
	if _, err := provider.CreateCheckoutSession(context.Background(), CheckoutRequest{
		AccountID:                 accountID,
		Lines:                     []CheckoutLine{{Description: "Annual mooring permit", AmountCents: 1250}},
		AllowedPaymentMethodTypes: allowedMethodsFor(MethodBank),
		BankVerificationMethod:    bankVerificationFor(MethodBank),
		IdempotencyKey:            "checkout-attempt-bank",
		SuccessURL:                "https://town.test/checkout/success",
	}); err != nil {
		t.Fatalf("CreateCheckoutSession (bank): %v", err)
	}
	if _, err := provider.CreateCheckoutSession(context.Background(), CheckoutRequest{
		AccountID:                 accountID,
		Lines:                     []CheckoutLine{{Description: "Annual mooring permit", AmountCents: 1250}},
		ApplicationFeeCents:       100,
		AllowedPaymentMethodTypes: allowedMethodsFor(MethodCard),
		IdempotencyKey:            "checkout-attempt-platform-fee",
		SuccessURL:                "https://town.test/checkout/success",
		CancelURL:                 "https://town.test/checkout/cancel",
		Email:                     "boater@example.test",
		Metadata:                  map[string]string{"invoice_id": "invoice-123"},
	}); err != nil {
		t.Fatalf("CreateCheckoutSession (platform fee): %v", err)
	}
	if err := provider.ExpireCheckoutSession(context.Background(), accountID, session.ID); err != nil {
		t.Fatalf("ExpireCheckoutSession: %v", err)
	}
	refund, err := provider.CreateRefund(context.Background(), RefundRequest{
		AccountID: accountID, PaymentIntentID: "pi_123", PaymentID: "payment-123",
		AttemptID: "attempt-123", IdempotencyKey: "refund-payment-123", AmountCents: 1250,
	})
	if err != nil {
		t.Fatalf("CreateRefund: %v", err)
	}
	if refund.ID != "re_123" || refund.Status != "succeeded" || refund.AmountCents != 1250 || refund.Currency != "usd" {
		t.Fatalf("created refund = %+v", refund)
	}
}

// PaymentCard reads the card from the payment intent's latest charge, on the connected
// account, expanding latest_charge; a bank debit names us_bank_account and the account's
// last four; a Link payment names Link and no digits.
func TestStripePaymentCardContract(t *testing.T) {
	const accountID = "acct_connected_123"
	provider := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Header.Get("Stripe-Account") != accountID {
			t.Errorf("Stripe-Account = %q", r.Header.Get("Stripe-Account"))
		}
		if r.Method != http.MethodGet {
			t.Errorf("method = %s", r.Method)
		}
		if got := r.URL.Query().Get("expand[0]"); got != "latest_charge" {
			t.Errorf("expand = %q, want latest_charge", got)
		}
		switch r.URL.Path {
		case "/v1/payment_intents/pi_card":
			_, _ = w.Write([]byte(`{"id":"pi_card","object":"payment_intent","latest_charge":{"id":"ch_1","object":"charge","payment_method_details":{"type":"card","card":{"brand":"visa","last4":"4242"}}}}`))
		case "/v1/payment_intents/pi_link":
			_, _ = w.Write([]byte(`{"id":"pi_link","object":"payment_intent","latest_charge":{"id":"ch_2","object":"charge","payment_method_details":{"type":"link","link":{"country":"US"}}}}`))
		case "/v1/payment_intents/pi_bank":
			_, _ = w.Write([]byte(`{"id":"pi_bank","object":"payment_intent","latest_charge":{"id":"ch_3","object":"charge","payment_method_details":{"type":"us_bank_account","us_bank_account":{"bank_name":"STRIPE TEST BANK","last4":"6789"}}}}`))
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
			http.NotFound(w, r)
		}
	})
	bank, err := provider.PaymentCard(context.Background(), accountID, "pi_bank")
	if err != nil || bank.Brand != "us_bank_account" || bank.Last4 != "6789" {
		t.Fatalf("bank: %+v %v", bank, err)
	}
	card, err := provider.PaymentCard(context.Background(), accountID, "pi_card")
	if err != nil || card.Brand != "visa" || card.Last4 != "4242" {
		t.Fatalf("card: %+v %v", card, err)
	}
	link, err := provider.PaymentCard(context.Background(), accountID, "pi_link")
	if err != nil || link.Brand != "link" || link.Last4 != "" {
		t.Fatalf("link: %+v %v", link, err)
	}
}
