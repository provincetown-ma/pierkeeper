package api

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"

	"github.com/google/uuid"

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
	case "checkout.session.completed", "checkout.session.expired":
		var sess struct {
			ID            string            `json:"id"`
			PaymentIntent string            `json:"payment_intent"`
			Metadata      map[string]string `json:"metadata"`
		}
		if err := json.Unmarshal(event.Data.Raw, &sess); err != nil || sess.ID == "" {
			w.WriteHeader(http.StatusOK) // malformed-but-signed: ack and ignore
			return
		}
		tid, ok := s.tenantForAccount(r.Context(), event.Account)
		if !ok {
			w.WriteHeader(http.StatusOK) // an account we don't know: ack and ignore
			return
		}
		// The session metadata carries the invoice (a pending payment has no DB link to it).
		invoiceID, perr := uuid.Parse(sess.Metadata["invoiceId"])
		if perr != nil {
			w.WriteHeader(http.StatusOK)
			return
		}
		var err error
		if string(event.Type) == "checkout.session.completed" {
			err = s.finance.SettleCheckout(r.Context(), tid, sess.ID, sess.PaymentIntent, invoiceID)
		} else {
			err = s.finance.FailCheckout(r.Context(), tid, sess.ID, invoiceID)
		}
		if err != nil {
			log.Printf("stripe webhook: %s %s: %v", event.Type, sess.ID, err)
			http.Error(w, "record failed", http.StatusInternalServerError) // let Stripe retry
			return
		}
	case "charge.refunded":
		var ch struct {
			PaymentIntent string `json:"payment_intent"`
		}
		if err := json.Unmarshal(event.Data.Raw, &ch); err != nil || ch.PaymentIntent == "" {
			w.WriteHeader(http.StatusOK)
			return
		}
		tid, ok := s.tenantForAccount(r.Context(), event.Account)
		if !ok {
			w.WriteHeader(http.StatusOK)
			return
		}
		// Catches BOTH our own refunds (idempotent confirmation) and refunds issued
		// straight from the Stripe dashboard, so the town's books follow either way.
		if err := s.finance.HandleChargeRefunded(r.Context(), tid, ch.PaymentIntent); err != nil {
			log.Printf("stripe webhook: charge.refunded %s: %v", ch.PaymentIntent, err)
			http.Error(w, "record failed", http.StatusInternalServerError)
			return
		}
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

// tenantForAccount resolves the connected-account id an event fired on to our tenant.
// tenant_stripe_accounts is the non-RLS platform table (Queries(), never WithTenantTx) —
// the webhook arrives with no tenant host, which is the whole reason that table exists.
func (s *Server) tenantForAccount(ctx context.Context, acct string) (uuid.UUID, bool) {
	if acct == "" {
		return uuid.Nil, false
	}
	tid, err := s.store.Queries().GetTenantForStripeAccount(ctx, acct)
	if err != nil {
		return uuid.Nil, false
	}
	return tid, true
}
