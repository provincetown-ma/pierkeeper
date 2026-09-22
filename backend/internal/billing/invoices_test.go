package billing

import (
	"testing"
	"time"
)

func TestInvoiceReference(t *testing.T) {
	at := time.Date(2026, 9, 18, 12, 0, 0, 0, time.UTC)
	if got := InvoiceReference(at, 42); got != "2026-0042" {
		t.Fatalf("InvoiceReference = %q, want 2026-0042", got)
	}
}

func TestInvoiceStatusFor(t *testing.T) {
	cases := []struct {
		name  string
		lines []string
		want  string
	}{
		{"any owed -> open", []string{"owed", "paid"}, "open"},
		{"all paid -> paid", []string{"paid", "paid"}, "paid"},
		{"paid+void -> paid", []string{"paid", "void"}, "paid"},
		{"mixed paid/refunded -> paid", []string{"refunded", "paid"}, "paid"},
		{"all refunded -> refunded", []string{"refunded", "refunded"}, "refunded"},
		{"refunded+void -> refunded", []string{"refunded", "void"}, "refunded"},
		{"all void -> void", []string{"void", "void"}, "void"},
		{"no lines -> open", []string{}, "open"},
	}
	for _, c := range cases {
		if got := invoiceStatusFor(c.lines); got != c.want {
			t.Fatalf("%s: got %q want %q", c.name, got, c.want)
		}
	}
}
