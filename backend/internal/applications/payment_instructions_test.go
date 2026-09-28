package applications

import (
	"strings"
	"testing"
)

// The invoice email must name every route the municipality accepts. It said cheque-or-cash
// only for months after card payment went live, so boaters were told to post a cheque for an
// invoice they could have paid from the button in the same email.
func TestPaymentInstructions(t *testing.T) {
	withCards := strings.Join(paymentInstructions(true), " ")
	if !strings.Contains(withCards, "card") {
		t.Errorf("a municipality that takes cards must be told so: %q", withCards)
	}
	if !strings.Contains(withCards, "check or cash") {
		t.Errorf("cheque and cash stay on offer alongside card: %q", withCards)
	}

	withoutCards := strings.Join(paymentInstructions(false), " ")
	if strings.Contains(withoutCards, "card") {
		t.Errorf("never offer a route the municipality cannot accept: %q", withoutCards)
	}
	if !strings.Contains(withoutCards, "check or cash") {
		t.Errorf("the offline route must still be named: %q", withoutCards)
	}
}
