package applications

import (
	"strings"
	"testing"
)

// The refund copy states the amount, the invoice, the town, and how THAT kind of payment
// comes back. A card refund names the card and the bank delay; an offline one names the
// office, because there is no card for the money to return to.
func TestRefundEmailBody(t *testing.T) {
	card := strings.Join(refundEmailBody(74182, "card", "2026-0003", "Provincetown Harbor"), "\n")
	for _, want := range []string{"We refunded $741.82 to you for invoice 2026-0003 from Provincetown Harbor.", "card you paid with", "5 to 10 business days"} {
		if !strings.Contains(card, want) {
			t.Fatalf("card body missing %q:\n%s", want, card)
		}
	}
	if strings.Contains(card, "office") {
		t.Fatalf("a card refund must not point at the office:\n%s", card)
	}

	check := strings.Join(refundEmailBody(5000, "check", "", "Gloucester"), "\n")
	for _, want := range []string{"We refunded $50.00 to you from Gloucester.", "your check payment", "harbormaster's office"} {
		if !strings.Contains(check, want) {
			t.Fatalf("check body missing %q:\n%s", want, check)
		}
	}
	if strings.Contains(check, "invoice") {
		t.Fatalf("no invoice reference ⇒ no invoice clause:\n%s", check)
	}

	other := strings.Join(refundEmailBody(100, "other", "", "Town"), "\n")
	if !strings.Contains(other, "your payment") || strings.Contains(other, "your other payment") {
		t.Fatalf("an 'other' method must read as a plain payment:\n%s", other)
	}
}

func TestRefundDueAgainLine(t *testing.T) {
	got := refundDueAgainLine("$720.00")
	if got != "Your permit stays active, so its fee of $720.00 is due again. Open the invoice to pay it." {
		t.Fatalf("got %q", got)
	}
}
