package api

import (
	"encoding/json"
	"io"
	"log"
	"net/http"

	"github.com/stripe/stripe-go/v82/webhook"
)

// handleStripeWebhook ingests Stripe Connect events. Hand-mounted (not in the OpenAPI
// spec) at the /api/v1 top level: resolved by connected-account id, NOT tenant host, and
// CSRF-exempt via the /webhooks/ prefix — the Postmark-webhook pattern. Signature-
// verified with STRIPE_WEBHOOK_SECRET (empty ⇒ 503, never accept unauthenticated
// writes). Always 200-acks verified, well-formed events (even unknown accounts/types)
// so Stripe doesn't retry-storm; 5xx only on our own persistence failure. NB: the
// Stripe endpoint must be configured to listen to events on CONNECTED accounts —
// direct charges + account.updated fire on the connected account, not the platform.
func (s *Server) handleStripeWebhook(w http.ResponseWriter, r *http.Request) {
	if s.stripeWebhookSecret == "" {
		http.Error(w, "payments not configured", http.StatusServiceUnavailable)
		return
	}
	payload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		http.Error(w, "bad payload", http.StatusBadRequest)
		return
	}
	event, err := webhook.ConstructEventWithOptions(payload, r.Header.Get("Stripe-Signature"),
		s.stripeWebhookSecret, webhook.ConstructEventOptions{IgnoreAPIVersionMismatch: true})
	if err != nil {
		http.Error(w, "bad signature", http.StatusUnauthorized)
		return
	}

	switch string(event.Type) {
	case "account.updated":
		var acct struct {
			ChargesEnabled   bool `json:"charges_enabled"`
			DetailsSubmitted bool `json:"details_submitted"`
		}
		if err := json.Unmarshal(event.Data.Raw, &acct); err != nil || event.Account == "" {
			w.WriteHeader(http.StatusOK) // malformed-but-signed: ack and ignore
			return
		}
		// An unknown account id is a 0-row UPDATE (nil error) — ack-and-ignore for free.
		if err := s.finance.HandleAccountUpdated(r.Context(), event.Account, acct.ChargesEnabled, acct.DetailsSubmitted); err != nil {
			log.Printf("stripe webhook: account.updated %s: %v", event.Account, err)
			http.Error(w, "record failed", http.StatusInternalServerError) // let Stripe retry
			return
		}
	}
	w.WriteHeader(http.StatusOK)
}
