package finance

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/stripe/stripe-go/v86"
)

func testStripeProvider(t *testing.T, handler http.HandlerFunc) *StripeProvider {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	backends := stripe.NewBackendsWithConfig(&stripe.BackendConfig{URL: stripe.String(server.URL)})
	return &StripeProvider{api: stripe.NewClient("sk_test_harbor", stripe.WithBackends(backends))}
}

func TestStripeV2CreateAccountAndEmbeddedOnboarding(t *testing.T) {
	var accountBody map[string]any
	var sessionAccount string
	var idempotencyKey string
	provider := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		switch r.URL.Path {
		case "/v2/core/accounts":
			idempotencyKey = r.Header.Get("Idempotency-Key")
			if err := json.Unmarshal(body, &accountBody); err != nil {
				t.Fatalf("decode account request: %v (%s)", err, body)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"acct_v2_123","object":"v2.core.account","applied_configurations":["merchant"],"livemode":false}`))
		case "/v1/account_sessions":
			values, err := url.ParseQuery(string(body))
			if err != nil {
				t.Fatal(err)
			}
			sessionAccount = values.Get("account")
			if values.Get("components[account_onboarding][enabled]") != "true" {
				t.Error("onboarding must be enabled")
			}
			if values.Get("components[account_onboarding][features][disable_stripe_user_authentication]") != "" {
				t.Error("retain Stripe authentication")
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"object":"account_session","client_secret":"acct_secret_test"}`))
		default:
			http.NotFound(w, r)
		}
	})

	request := AccountRequest{
		MunicipalityName: "Town of Harbor", ContactEmail: "admin@harbor.test",
		TenantID: "tenant-123", IdempotencyKey: "hm-connect-account:tenant-123",
	}
	id, err := provider.CreateAccount(context.Background(), request)
	if err != nil || id != "acct_v2_123" {
		t.Fatalf("CreateAccount = %q, %v", id, err)
	}
	if idempotencyKey != request.IdempotencyKey {
		t.Fatalf("idempotency key = %q", idempotencyKey)
	}
	if accountBody["dashboard"] != "full" || accountBody["display_name"] != request.MunicipalityName || accountBody["contact_email"] != request.ContactEmail {
		t.Fatalf("account identity fields: %#v", accountBody)
	}
	configuration := accountBody["configuration"].(map[string]any)
	merchant := configuration["merchant"].(map[string]any)
	capabilities := merchant["capabilities"].(map[string]any)
	card := capabilities["card_payments"].(map[string]any)
	if card["requested"] != true {
		t.Fatalf("card capability not requested: %#v", accountBody)
	}
	if _, recipient := configuration["recipient"]; recipient {
		t.Fatalf("direct charges must not request recipient/transfers: %#v", configuration)
	}
	defaults := accountBody["defaults"].(map[string]any)
	responsibilities := defaults["responsibilities"].(map[string]any)
	if responsibilities["fees_collector"] != "stripe" || responsibilities["losses_collector"] != "stripe" {
		t.Fatalf("full-dashboard responsibilities: %#v", responsibilities)
	}
	metadata := accountBody["metadata"].(map[string]any)
	if metadata["harbor_master_tenant_id"] != request.TenantID {
		t.Fatalf("tenant metadata: %#v", metadata)
	}

	secret, err := provider.CreateAccountSession(context.Background(), id)
	if err != nil || secret != "acct_secret_test" || sessionAccount != id {
		t.Fatalf("CreateAccountSession = %q, %v, account=%q", secret, err, sessionAccount)
	}

}

func TestStripeV2GetAccountNormalizesCapabilitiesAndFiltersRequirements(t *testing.T) {
	var stripeContext, requestTrigger string
	provider := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/v2/core/accounts/acct_v2_123" {
			http.NotFound(w, r)
			return
		}
		if query := r.URL.RawQuery; !strings.Contains(query, "configuration.merchant") ||
			!strings.Contains(query, "requirements") || !strings.Contains(query, "future_requirements") {
			t.Fatalf("missing include-dependent fields: %s", query)
		}
		stripeContext = r.Header.Get("Stripe-Context")
		requestTrigger = r.Header.Get("Stripe-Request-Trigger")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
          "id":"acct_v2_123","object":"v2.core.account","closed":false,
          "configuration":{"merchant":{"applied":true,"capabilities":{
            "card_payments":{"status":"active","status_details":[]},
            "stripe_balance":{"payouts":{"status":"pending","status_details":[]}}
          }}},
          "requirements":{"entries":[
            {"awaiting_action_from":"user","impact":{"restricts_capabilities":[{"configuration":"merchant","capability":"card_payments","deadline":{"status":"currently_due"}}]}},
            {"awaiting_action_from":"stripe","impact":{"restricts_capabilities":[{"configuration":"merchant","capability":"card_payments","deadline":{"status":"past_due"}}]}},
            {"awaiting_action_from":"user","impact":{"restricts_capabilities":[{"configuration":"customer","capability":"automatic_indirect_tax","deadline":{"status":"past_due"}}]}},
            {"awaiting_action_from":"user","impact":{"restricts_capabilities":[{"configuration":"merchant","capability":"card_payments","deadline":{"status":"eventually_due"}}]}}
          ]},
          "future_requirements":{"entries":[
            {"awaiting_action_from":"user","impact":{"restricts_capabilities":[{"configuration":"merchant","capability":"stripe_balance.payouts","deadline":{"status":"eventually_due"}}]}},
            {"awaiting_action_from":"user","impact":{"restricts_capabilities":[{"configuration":"merchant","capability":"card_payments","deadline":{"status":"currently_due"}}]}}
          ]}
        }`))
	})

	account, err := provider.GetAccount(context.Background(), "acct_v2_123", AccountLookupOptions{
		StripeContext: "org_123/acct_context", EventID: "evt_v2_123",
	})
	if err != nil {
		t.Fatal(err)
	}
	if account.CardPaymentsStatus != CapabilityActive || account.PayoutsStatus != CapabilityPending {
		t.Fatalf("capabilities: %+v", account)
	}
	if account.RequirementsDue != 1 || account.FutureRequirementsDue != 2 {
		t.Fatalf("filtered requirements: %+v", account)
	}
	if stripeContext != "org_123/acct_context" || requestTrigger != "event=evt_v2_123" {
		t.Fatalf("thin-event request context lost: context=%q trigger=%q", stripeContext, requestTrigger)
	}
	// Card payments active with payouts still pending: the municipality MAY collect.
	// Stripe treats the two capabilities independently, and these are direct charges, so
	// the money lands in the town's own Stripe balance. Payouts only decide whether
	// Stripe sweeps that balance to the bank.
	if !account.CanAcceptPayments() {
		t.Fatal("active card payments must allow checkout, even while payouts are pending")
	}
}

func TestStripeV2GetAccountMissingIncludesAreUnknown(t *testing.T) {
	provider := testStripeProvider(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"acct_v2_123","object":"v2.core.account","configuration":{"merchant":{"capabilities":{"card_payments":{"status":"active"},"stripe_balance":{"payouts":{"status":"active"}}}}}}`))
	})
	account, err := provider.GetAccount(context.Background(), "acct_v2_123", AccountLookupOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if account.CardPaymentsStatus != CapabilityUnknown || account.PayoutsStatus != CapabilityUnknown || account.CanAcceptPayments() {
		t.Fatalf("missing fields must fail closed: %+v", account)
	}
}

func TestStripeV2GetClosedAccountWithoutIncludesIsTerminal(t *testing.T) {
	provider := testStripeProvider(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"acct_v2_closed","object":"v2.core.account","closed":true}`))
	})
	account, err := provider.GetAccount(context.Background(), "acct_v2_closed", AccountLookupOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if !account.Closed || account.CardPaymentsStatus != CapabilityRestricted ||
		account.PayoutsStatus != CapabilityRestricted || account.CanAcceptPayments() {
		t.Fatalf("closed account must remain terminal without includes: %+v", account)
	}
}
