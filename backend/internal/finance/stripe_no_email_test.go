package finance

import (
	"context"
	"net/http"
	"testing"
)

// A person with no email (issue #15) pays with no email on the Checkout Session: Stripe gets no
// customer_email and no receipt_email, so it does not ask for or send a receipt to a blank address.
func TestStripeCheckoutSendsNoEmailForAPersonWithNone(t *testing.T) {
	const accountID = "acct_connected_123"
	seen := false
	provider := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path != "/v1/checkout/sessions" {
			http.NotFound(w, r)
			return
		}
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		seen = true
		for key := range r.Form {
			if key == "customer_email" || key == "payment_intent_data[receipt_email]" || key == "customer" {
				t.Errorf("a person with no email must not send %q, got %q", key, r.Form.Get(key))
			}
		}
		_, _ = w.Write([]byte(`{"id":"cs_9","object":"checkout.session","client_secret":"cs_9_secret_test"}`))
	})
	if _, err := provider.CreateCheckoutSession(context.Background(), CheckoutRequest{
		AccountID:                 accountID,
		Lines:                     []CheckoutLine{{Description: "Ice", AmountCents: 500}},
		AllowedPaymentMethodTypes: allowedMethodsFor(MethodCard),
		IdempotencyKey:            "checkout-no-email",
		SuccessURL:                "https://town.test/checkout/success",
		Email:                     "",
	}); err != nil {
		t.Fatalf("CreateCheckoutSession: %v", err)
	}
	if !seen {
		t.Fatal("the session was not created")
	}
}
