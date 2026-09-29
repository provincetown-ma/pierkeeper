package billing

import (
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestPlanAllocation(t *testing.T) {
	a, b := uuid.New(), uuid.New()
	lines := []OwedLine{{ID: a, AmountCents: 72000}, {ID: b, AmountCents: 5000}}

	// Full balance: every line paid in full, nothing split.
	full, err := PlanAllocation(lines, 77000)
	if err != nil || len(full) != 2 || full[0].Split || full[1].Split || full[0].PaidCents != 72000 || full[1].PaidCents != 5000 {
		t.Fatalf("full: %+v %v", full, err)
	}
	// A part-payment inside the first line splits it and leaves the second line owed.
	part, err := PlanAllocation(lines, 20000)
	if err != nil || len(part) != 1 || !part[0].Split || part[0].LineID != a || part[0].PaidCents != 20000 {
		t.Fatalf("part: %+v %v", part, err)
	}
	// A part-payment that covers the first line and part of the second.
	span, err := PlanAllocation(lines, 74000)
	if err != nil || len(span) != 2 || span[0].Split || !span[1].Split || span[1].PaidCents != 2000 {
		t.Fatalf("span: %+v %v", span, err)
	}
	// Exactly the first line: paid in full, not split.
	exact, err := PlanAllocation(lines, 72000)
	if err != nil || len(exact) != 1 || exact[0].Split {
		t.Fatalf("exact: %+v %v", exact, err)
	}
	if _, err := PlanAllocation(lines, 77001); !errors.Is(err, ErrPaymentTooLarge) {
		t.Fatalf("overpay: %v", err)
	}
	if _, err := PlanAllocation(lines, 99); !errors.Is(err, ErrPaymentTooSmall) {
		t.Fatalf("tiny part-payment: %v", err)
	}
	// The minimum does not stop paying off a small remaining balance in full.
	if steps, err := PlanAllocation([]OwedLine{{ID: a, AmountCents: 50}}, 50); err != nil || len(steps) != 1 || steps[0].Split {
		t.Fatalf("small full balance: %+v %v", steps, err)
	}
	// Paying $769.99 of $770 would leave 1¢, which no card can be charged.
	if _, err := PlanAllocation(lines, 76999); !errors.Is(err, ErrRemainderTooSmall) {
		t.Fatalf("tiny remainder: %v", err)
	}
	if _, err := PlanAllocation(nil, 100); !errors.Is(err, ErrNoOwedLines) {
		t.Fatalf("nothing owed: %v", err)
	}
}
