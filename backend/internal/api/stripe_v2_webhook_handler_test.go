package api

import (
	"fmt"
	"testing"

	"github.com/stripe/stripe-go/v87"
)

func TestStripeV2AccountEventAcceptedTypes(t *testing.T) {
	client := *stripe.NewClient("sk_test_unit")
	tests := []struct {
		name        string
		eventType   string
		relatedType string
		wantID      string
		wantClosed  bool
		wantHandled bool
	}{
		{"created", "v2.core.account.created", "v2.core.account", "acct_123", false, true},
		{"updated", "v2.core.account.updated", "v2.core.account", "acct_123", false, true},
		{"merchant capability", "v2.core.account[configuration.merchant].capability_status_updated", "v2.core.account", "acct_123", false, true},
		{"merchant configuration", "v2.core.account[configuration.merchant].updated", "v2.core.account", "acct_123", false, true},
		{"requirements", "v2.core.account[requirements].updated", "v2.core.account", "acct_123", false, true},
		{"future requirements", "v2.core.account[future_requirements].updated", "v2.core.account", "acct_123", false, true},
		{"closed", "v2.core.account.closed", "v2.core.account", "acct_123", true, true},
		{"recognized type with wrong related object", "v2.core.account.updated", "v2.core.other", "", false, true},
		{"unknown", "v2.core.account.imaginary", "v2.core.account", "", false, false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			payload := fmt.Appendf(nil,
				`{"id":"evt_123","object":"v2.core.event","type":%q,"related_object":{"id":"acct_123","type":%q,"url":"/v2/core/accounts/acct_123"}}`,
				tt.eventType, tt.relatedType)
			notification, err := stripe.EventNotificationFromJSON(payload, client)
			if err != nil {
				t.Fatalf("parse %s: %v", tt.eventType, err)
			}
			id, closed, handled := stripeV2AccountEvent(notification)
			if id != tt.wantID || closed != tt.wantClosed || handled != tt.wantHandled {
				t.Fatalf("stripeV2AccountEvent(%s) = (%q, %t, %t), want (%q, %t, %t)",
					tt.eventType, id, closed, handled, tt.wantID, tt.wantClosed, tt.wantHandled)
			}
		})
	}
}
