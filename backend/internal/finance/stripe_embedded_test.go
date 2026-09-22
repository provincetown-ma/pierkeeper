package finance

import (
	"context"
	"fmt"
	"net/http"
	"testing"
)

func TestStripeRetrieveEmbeddedCheckout(t *testing.T) {
	for _, test := range []struct {
		name, status, mode, secret string
		wantError                  bool
	}{
		{"resume", "open", "elements", "cs_resume_secret_test", false},
		{"complete", "complete", "elements", "", true},
		{"expired", "expired", "elements", "", true},
		{"hosted", "open", "hosted_page", "", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			provider := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.URL.Path != "/v1/checkout/sessions/cs_resume" {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
				}
				if r.Header.Get("Stripe-Account") != "acct_town" {
					t.Error("missing connected account scope")
				}
				w.Header().Set("Content-Type", "application/json")
				fmt.Fprintf(w, `{"id":"cs_resume","object":"checkout.session","status":%q,"ui_mode":%q,"client_secret":%q}`, test.status, test.mode, test.secret)
			})
			session, err := provider.RetrieveCheckoutSession(context.Background(), "acct_town", "cs_resume")
			if (err != nil) != test.wantError {
				t.Fatalf("retrieve error = %v", err)
			}
			if !test.wantError && (session.ID != "cs_resume" || session.ClientSecret != test.secret) {
				t.Fatalf("invalid resumed session")
			}
		})
	}
}
