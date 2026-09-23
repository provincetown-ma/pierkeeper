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
			if got := r.Header.Get("Idempotency-Key"); got != "checkout-attempt-123" {
				t.Errorf("create session idempotency key = %q", got)
			}
			want := map[string]string{
				"adaptive_pricing[enabled]":                     "false",
				"mode":                                          "payment",
				"excluded_payment_method_types[0]":              "us_bank_account",
				"excluded_payment_method_types[1]":              "pay_by_bank",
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
			// Stripe forbids the payment_method_types allowlist: it disables dynamic
			// payment methods. We must never send it.
			if got := r.Form.Get("payment_method_types[0]"); got != "" {
				t.Errorf("payment_method_types must never be sent, got %q", got)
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
		AccountID:                  accountID,
		Lines:                      []CheckoutLine{{Description: "Annual mooring permit", AmountCents: 1250}},
		ExcludedPaymentMethodTypes: []string{"us_bank_account", "pay_by_bank"},
		IdempotencyKey:             "checkout-attempt-123",
		SuccessURL:                 "https://town.test/checkout/success",
		CancelURL:                  "https://town.test/checkout/cancel",
		Email:                      "boater@example.test",
		Metadata:                   map[string]string{"invoice_id": "invoice-123"},
	})
	if err != nil {
		t.Fatalf("CreateCheckoutSession: %v", err)
	}
	if session.ID != "cs_123" || session.ClientSecret != "cs_123_secret_test" {
		t.Fatalf("created session = %+v", session)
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
