package finance

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
)

// pmcListJSON is one page of payment method configurations for a connected account: a
// non-default one first (with bank on, so a wrong pick is visible), then the default one
// with the given bank display value.
func pmcListJSON(bankValue string) string {
	available := "false"
	if bankValue == "on" {
		available = "true"
	}
	return `{"object":"list","has_more":false,"url":"/v1/payment_method_configurations","data":[
	  {"id":"pmc_other","object":"payment_method_configuration","is_default":false,"active":true,
	   "us_bank_account":{"available":true,"display_preference":{"overridable":null,"preference":"on","value":"on"}}},
	  {"id":"pmc_default","object":"payment_method_configuration","is_default":true,"active":true,"parent":null,
	   "us_bank_account":{"available":` + available + `,"display_preference":{"overridable":null,"preference":"` + bankValue + `","value":"` + bankValue + `"}}}]}`
}

type pmcCall struct {
	method, path, account string
	form                  url.Values
}

// pmcServer records every payment method configuration call and serves the list with the
// given bank value. updateStatus, when not 200, makes the update fail.
func pmcServer(t *testing.T, bankValue string, updateStatus int) (*StripeProvider, *[]pmcCall) {
	t.Helper()
	var mu sync.Mutex
	calls := []pmcCall{}
	provider := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if !strings.HasPrefix(r.URL.Path, "/v1/payment_method_configurations") {
			// The Accounts v2 capability update and retrieve.
			_, _ = w.Write([]byte(`{"id":"acct_v2_123","object":"v2.core.account","closed":false,
			  "configuration":{"merchant":{"capabilities":{"card_payments":{"status":"active"},
			    "ach_debit_payments":{"status":"active"},"stripe_balance":{"payouts":{"status":"active"}}}}},
			  "requirements":{"entries":[]},"future_requirements":{"entries":[]}}`))
			return
		}
		raw, _ := io.ReadAll(r.Body)
		form, _ := url.ParseQuery(string(raw))
		mu.Lock()
		calls = append(calls, pmcCall{r.Method, r.URL.Path, r.Header.Get("Stripe-Account"), form})
		mu.Unlock()
		if r.Method == http.MethodPost {
			if updateStatus != http.StatusOK {
				w.WriteHeader(updateStatus)
				_, _ = w.Write([]byte(`{"error":{"type":"invalid_request_error","message":"no"}}`))
				return
			}
			_, _ = w.Write([]byte(`{"id":"pmc_default","object":"payment_method_configuration","is_default":true,
			  "us_bank_account":{"available":true,"display_preference":{"preference":"on","value":"on"}}}`))
			return
		}
		_, _ = w.Write([]byte(pmcListJSON(bankValue)))
	})
	return provider, &calls
}

// Enable bank payments turns bank ON in the connected account's OWN default configuration:
// a list and an update, both on the connected account (Stripe-Account header).
func TestStripeRequestBankPaymentsTurnsTheMethodOn(t *testing.T) {
	provider, calls := pmcServer(t, "off", http.StatusOK)
	if err := provider.RequestBankPayments(context.Background(), "acct_v2_123"); err != nil {
		t.Fatal(err)
	}
	if len(*calls) != 2 {
		t.Fatalf("want a list and an update, got %+v", *calls)
	}
	list, update := (*calls)[0], (*calls)[1]
	if list.method != http.MethodGet || list.path != "/v1/payment_method_configurations" || list.account != "acct_v2_123" {
		t.Fatalf("list call: %+v", list)
	}
	if update.method != http.MethodPost || update.path != "/v1/payment_method_configurations/pmc_default" || update.account != "acct_v2_123" {
		t.Fatalf("the update must go to the DEFAULT configuration on the connected account: %+v", update)
	}
	if got := update.form.Get("us_bank_account[display_preference][preference]"); got != "on" || len(update.form) != 1 {
		t.Fatalf("the update must set only the bank preference to on: %v", update.form)
	}
}

// A repeat press when the method is already on changes nothing.
func TestStripeRequestBankPaymentsMethodAlreadyOn(t *testing.T) {
	provider, calls := pmcServer(t, "on", http.StatusOK)
	if err := provider.RequestBankPayments(context.Background(), "acct_v2_123"); err != nil {
		t.Fatal(err)
	}
	if len(*calls) != 1 || (*calls)[0].method != http.MethodGet {
		t.Fatalf("an already-on method must not be updated: %+v", *calls)
	}
}

// A failed update is returned, so the administrator knows bank payments are still off.
func TestStripeRequestBankPaymentsMethodUpdateFails(t *testing.T) {
	provider, _ := pmcServer(t, "off", http.StatusBadRequest)
	if err := provider.RequestBankPayments(context.Background(), "acct_v2_123"); err == nil {
		t.Fatal("a failed configuration update must be an error")
	}
}

// The status refresh reads the method from the default configuration. A failed read is
// false (fail closed) and does not fail the refresh.
func TestStripeGetAccountReadsBankMethod(t *testing.T) {
	for _, tc := range []struct {
		value string
		want  bool
	}{{"on", true}, {"off", false}} {
		provider, calls := pmcServer(t, tc.value, http.StatusOK)
		got, err := provider.GetAccount(context.Background(), "acct_v2_123", AccountLookupOptions{})
		if err != nil {
			t.Fatal(err)
		}
		if got.BankMethodEnabled != tc.want || got.CanAcceptBankPayments() != tc.want {
			t.Fatalf("value %q: enabled=%v accept=%v", tc.value, got.BankMethodEnabled, got.CanAcceptBankPayments())
		}
		if len(*calls) != 1 || (*calls)[0].account != "acct_v2_123" {
			t.Fatalf("the read must list on the connected account: %+v", *calls)
		}
	}

	failing := testStripeProvider(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1/payment_method_configurations" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"error":{"type":"invalid_request_error","message":"no"}}`))
			return
		}
		_, _ = w.Write([]byte(`{"id":"acct_v2_123","object":"v2.core.account","closed":false,
		  "configuration":{"merchant":{"capabilities":{"card_payments":{"status":"active"},
		    "ach_debit_payments":{"status":"active"},"stripe_balance":{"payouts":{"status":"active"}}}}},
		  "requirements":{"entries":[]},"future_requirements":{"entries":[]}}`))
	})
	got, err := failing.GetAccount(context.Background(), "acct_v2_123", AccountLookupOptions{})
	if err != nil {
		t.Fatalf("a failed method read must not fail the refresh: %v", err)
	}
	if got.BankMethodEnabled || got.CanAcceptBankPayments() || !got.CanAcceptPayments() {
		t.Fatalf("a failed read must fail closed for bank only: %+v", got)
	}
}
