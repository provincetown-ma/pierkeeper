package applications

import (
	"strings"
	"testing"
)

// The holder copy states the amount and the invoice, says the permit stays active, states
// what is due again (the fee excluded), lists the lines, and names every way to pay.
func TestBankFailedHolderBody(t *testing.T) {
	body := bankFailedHolderBody(72500, 72000, "2026-0007", []string{"Mooring permit — $720.00"}, true)
	want := []string{
		"Your bank payment of $725.00 for invoice 2026-0007 did not go through. Your permit stays active. $720.00 is due again.",
		"Mooring permit — $720.00",
		"Pay online by card or bank, or by check or cash at the harbormaster's office.",
	}
	if strings.Join(body, "\n") != strings.Join(want, "\n") {
		t.Fatalf("holder body:\n%s\nwant:\n%s", strings.Join(body, "\n"), strings.Join(want, "\n"))
	}

	noRef := strings.Join(bankFailedHolderBody(5000, 5000, "", nil, true), "\n")
	if strings.Contains(noRef, "invoice") || !strings.Contains(noRef, "Your bank payment of $50.00 did not go through.") {
		t.Fatalf("no invoice reference ⇒ no invoice clause:\n%s", noRef)
	}

	// The harbormaster cancelled the permit while the payment cleared: nothing is due, and
	// the copy must not claim the permit stays active or ask for payment.
	cancelled := strings.Join(bankFailedHolderBody(5000, 0, "2026-0008", nil, true), "\n")
	if strings.Contains(cancelled, "stays active") || strings.Contains(cancelled, "Pay online") ||
		!strings.Contains(cancelled, "nothing is due again") {
		t.Fatalf("cancelled-permit copy:\n%s", cancelled)
	}

	// A manual or waitlist invoice has no permit: the copy must not mention one.
	manual := strings.Join(bankFailedHolderBody(5000, 5000, "2026-0009", []string{"Dock fee — $50.00"}, false), "\n")
	if strings.Contains(manual, "permit") || !strings.Contains(manual, "did not go through. $50.00 is due again.") {
		t.Fatalf("no-permit copy:\n%s", manual)
	}
}

func TestBankFailedHolderSubject(t *testing.T) {
	if got := bankFailedHolderSubject("Provincetown"); got != "Your bank payment did not go through — Provincetown" {
		t.Fatalf("subject: %q", got)
	}
}

// The harbormaster copy names the holder, the amount and the invoice, and says the record
// is back in the queue with the permit still active.
func TestBankFailedAdminLine(t *testing.T) {
	got := bankFailedAdminLine("Pat Boater", 72500, 72000, "2026-0007", true)
	if got != "Pat Boater's bank payment of $725.00 for invoice 2026-0007 failed. The permit stays active and is back in your queue." {
		t.Fatalf("admin line: %q", got)
	}
	if got := bankFailedAdminLine("", 100, 100, "", true); !strings.HasPrefix(got, "A holder's bank payment of $1.00 failed.") {
		t.Fatalf("no name, no reference: %q", got)
	}
	if got := bankFailedAdminLine("pat@x.test", 100, 0, "", true); !strings.Contains(got, "already cancelled") || strings.Contains(got, "queue") {
		t.Fatalf("cancelled permit: %q", got)
	}
	if got := bankFailedAdminLine("Pat", 5000, 5000, "", false); got != "Pat's bank payment of $50.00 failed. $50.00 is owed again on the invoice." {
		t.Fatalf("no permit: %q", got)
	}
}
