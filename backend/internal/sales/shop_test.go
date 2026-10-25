package sales

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestOnlineBuyer(t *testing.T) {
	cases := []struct {
		online   string
		signedIn bool
		want     bool
	}{
		{OnlineOff, true, false},
		{OnlineOff, false, false},
		{OnlineMembers, false, false},
		{OnlineMembers, true, true},
		{OnlineAnyone, false, true},
		{OnlineAnyone, true, true},
		{"later", true, false},
	}
	for _, c := range cases {
		if got := OnlineBuyer(c.online, c.signedIn); got != c.want {
			t.Errorf("OnlineBuyer(%q, %v) = %v, want %v", c.online, c.signedIn, got, c.want)
		}
	}
}

func TestValidOnlineSale(t *testing.T) {
	for _, ok := range []string{OnlineOff, OnlineMembers, OnlineAnyone} {
		if !validOnlineSale(ok) {
			t.Errorf("%q must be valid", ok)
		}
	}
	for _, bad := range []string{"", "later", "ANYONE"} {
		if validOnlineSale(bad) {
			t.Errorf("%q must be refused", bad)
		}
	}
}

func TestCleanPurchase(t *testing.T) {
	ice, buyer := uuid.New(), uuid.New()
	want := func(in PurchaseInput, field string) {
		t.Helper()
		in.Buyer, in.SignedIn = buyer, true
		err := cleanPurchase(&in)
		se, ok := err.(*Error)
		if !ok || se.Field != field || se.Status != 400 {
			t.Fatalf("want a 400 on %q, got %v", field, err)
		}
	}
	want(PurchaseInput{Settlement: "paid", Lines: []SaleLine{{ice, 1}}}, "settlement")
	want(PurchaseInput{Settlement: PurchasePayNow}, "lines")
	many := make([]SaleLine, 51)
	for i := range many {
		many[i] = SaleLine{ProductID: ice, Quantity: 1}
	}
	want(PurchaseInput{Settlement: PurchasePayNow, Lines: many}, "lines")
	want(PurchaseInput{Settlement: PurchasePayNow, Lines: []SaleLine{{ice, 0}}}, "lines[0].quantity")
	want(PurchaseInput{Settlement: PurchasePayNow, Lines: []SaleLine{{uuid.Nil, 1}}}, "lines[0].productId")
	ok := PurchaseInput{Buyer: buyer, SignedIn: true, Settlement: PurchaseAccount, Lines: []SaleLine{{ice, 2}}}
	if err := cleanPurchase(&ok); err != nil {
		t.Fatalf("a good purchase: %v", err)
	}
	// A guest may only pay now.
	guest := PurchaseInput{Buyer: buyer, Settlement: PurchaseAccount, Lines: []SaleLine{{ice, 2}}}
	if err := cleanPurchase(&guest); err == nil || err.(*Error).Field != "settlement" {
		t.Fatalf("a guest on account: %v", err)
	}
}

func TestPurchaseSentence(t *testing.T) {
	items := []string{"Ice × 2 (bag @ $5.00)", "Bait × 1 (dozen @ $3.00)"}
	if got := purchaseSentence("Jane Doe", items, 1300, SettleOnline); got != "Jane Doe bought Ice × 2 (bag @ $5.00), Bait × 1 (dozen @ $3.00) online ($13.00, to pay)" {
		t.Errorf("online: %q", got)
	}
	if got := purchaseSentence("Jane Doe", items[:1], 1000, SettleAccount); got != "Jane Doe bought Ice × 2 (bag @ $5.00) online ($10.00, on account)" {
		t.Errorf("account: %q", got)
	}
}

func TestAbandonedCutoff(t *testing.T) {
	now := time.Date(2026, 10, 23, 12, 0, 0, 0, time.UTC)
	cutoff := abandonedCutoff(now)
	if !now.Add(-2*time.Hour - time.Second).Before(cutoff) {
		t.Error("a purchase older than 2 hours is abandoned")
	}
	if now.Add(-time.Hour - 59*time.Minute).Before(cutoff) {
		t.Error("a purchase younger than 2 hours is not abandoned")
	}
}
