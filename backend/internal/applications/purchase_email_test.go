package applications

import (
	"reflect"
	"testing"
)

func TestPurchaseEmailLines(t *testing.T) {
	lines := []purchaseLine{{"Ice × 2 (bag @ $5.00)", 1000}, {"Bait × 1 (dozen @ $3.00)", 300}}
	cases := []struct {
		name string
		paid purchasePaid
		ref  string
		want []string
	}{
		{"card", purchasePaid{Method: "card", Brand: "visa", Last4: "4242", Status: "succeeded"}, "2026-0042", []string{
			"Your purchase at Provincetown.",
			"Ice × 2 (bag @ $5.00) — $10.00",
			"Bait × 1 (dozen @ $3.00) — $3.00",
			"Total: $13.00.",
			"Paid by Visa •••• 4242.",
			"Show this email to the harbormaster's staff to collect your purchase.",
			"Invoice 2026-0042.",
		}},
		{"card brand not read yet", purchasePaid{Method: "card", Status: "succeeded"}, "2026-0042", []string{
			"Your purchase at Provincetown.",
			"Ice × 2 (bag @ $5.00) — $10.00",
			"Bait × 1 (dozen @ $3.00) — $3.00",
			"Total: $13.00.",
			"Paid by card.",
			"Show this email to the harbormaster's staff to collect your purchase.",
			"Invoice 2026-0042.",
		}},
		{"bank clearing", purchasePaid{Method: "us_bank_account", Brand: "us_bank_account", Last4: "6789", Status: "processing"}, "2026-0043", []string{
			"Your purchase at Provincetown.",
			"Ice × 2 (bag @ $5.00) — $10.00",
			"Bait × 1 (dozen @ $3.00) — $3.00",
			"Total: $13.00.",
			"Bank payment started from Bank •••• 6789; it clears in up to 4 business days.",
			"Show this email to the harbormaster's staff to collect your purchase.",
			"Invoice 2026-0043.",
		}},
		{"on account", purchasePaid{}, "", []string{
			"Your purchase at Provincetown.",
			"Ice × 2 (bag @ $5.00) — $10.00",
			"Bait × 1 (dozen @ $3.00) — $3.00",
			"Total: $13.00.",
			"This is on your account. The harbormaster's office bills it later.",
			"Show this email to the harbormaster's staff to collect your purchase.",
		}},
	}
	for _, c := range cases {
		got := purchaseEmailLines("Provincetown", lines, 1300, c.ref, c.paid)
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s:\n got %q\nwant %q", c.name, got, c.want)
		}
	}
}
