package finance

import (
	"errors"
	"net/http"
	"testing"

	"github.com/stripe/stripe-go/v86"
)

func TestStripeCheckoutSessionMayExist(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{"transport", errors.New("connection reset"), true},
		{"invalid request", &stripe.Error{HTTPStatusCode: http.StatusBadRequest, Type: stripe.ErrorTypeInvalidRequest}, false},
		{"permission", &stripe.Error{HTTPStatusCode: http.StatusForbidden, Type: stripe.ErrorTypeInvalidRequest}, false},
		{"idempotency mismatch", &stripe.Error{HTTPStatusCode: http.StatusBadRequest, Type: stripe.ErrorTypeIdempotency}, true},
		{"conflict", &stripe.Error{HTTPStatusCode: http.StatusConflict, Type: stripe.ErrorTypeAPI}, true},
		{"server error", &stripe.Error{HTTPStatusCode: http.StatusInternalServerError, Type: stripe.ErrorTypeAPI}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := stripeCheckoutSessionMayExist(tt.err); got != tt.want {
				t.Fatalf("stripeCheckoutSessionMayExist() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestCheckoutSessionMayExistDefaultsSafe(t *testing.T) {
	base := errors.New("provider error")
	if !checkoutSessionMayExist(base) {
		t.Fatal("unknown provider errors must be treated as ambiguous")
	}
	if checkoutSessionMayExist(wrapCheckoutCreateError(base, false)) {
		t.Fatal("definitive provider rejection should permit local cleanup")
	}
	if !checkoutSessionMayExist(wrapCheckoutCreateError(base, true)) {
		t.Fatal("ambiguous provider result must retain the durable attempt")
	}
}
