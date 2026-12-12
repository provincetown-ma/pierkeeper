package sales

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestMoney(t *testing.T) {
	for cents, want := range map[int]string{0: "$0.00", 5: "$0.05", 500: "$5.00", 123456: "$1,234.56", 100000000: "$1,000,000.00", -250: "-$2.50"} {
		if got := Money(cents); got != want {
			t.Errorf("Money(%d) = %q, want %q", cents, got, want)
		}
	}
}

func TestMessages(t *testing.T) {
	if got := LineDescription("Ice", "bag", 2, 500); got != "Ice × 2 (bag @ $5.00)" {
		t.Errorf("LineDescription: %q", got)
	}
	if got := LimitMessage("Jane Doe", 28000, 30000, 31000); got != "Jane Doe's account is at $280.00 of $300.00. This sale would make it $310.00." {
		t.Errorf("LimitMessage: %q", got)
	}
	if got := NotAllowedMessage("Jane Doe"); got != "Jane Doe cannot buy on account. Ask an admin to allow it, or take payment now." {
		t.Errorf("NotAllowedMessage: %q", got)
	}
}

func TestCleanSale(t *testing.T) {
	p := uuid.New()
	ok := func() SaleInput {
		return SaleInput{CustomerUserID: uuid.New(), Settlement: SettlePaid, Method: "cash", Lines: []SaleLine{{ProductID: p, Quantity: 2}}}
	}
	cases := []struct {
		name  string
		edit  func(*SaleInput)
		field string
	}{
		{"valid", func(*SaleInput) {}, ""},
		{"bad settlement", func(in *SaleInput) { in.Settlement = "barter" }, "settlement"},
		{"no customer", func(in *SaleInput) { in.CustomerUserID = uuid.Nil }, "customerUserId"},
		{"no lines", func(in *SaleInput) { in.Lines = nil }, "lines"},
		{"too many lines", func(in *SaleInput) { in.Lines = make([]SaleLine, MaxLines+1) }, "lines"},
		{"quantity 0", func(in *SaleInput) { in.Lines[0].Quantity = 0 }, "lines[0].quantity"},
		{"quantity 1000", func(in *SaleInput) { in.Lines[0].Quantity = 1000 }, "lines[0].quantity"},
		{"no product", func(in *SaleInput) { in.Lines[0].ProductID = uuid.Nil }, "lines[0].productId"},
		{"paid without method", func(in *SaleInput) { in.Method = "" }, "method"},
		{"paid by card", func(in *SaleInput) { in.Method = "card" }, "method"},
		{"account ignores method", func(in *SaleInput) { in.Settlement = SettleAccount; in.Method = "card" }, ""},
	}
	for _, c := range cases {
		in := ok()
		c.edit(&in)
		err := cleanSale(&in)
		if c.field == "" {
			if err != nil {
				t.Errorf("%s: unexpected %v", c.name, err)
			}
			continue
		}
		e, isErr := err.(*Error)
		if !isErr || e.Field != c.field || e.Status != 400 {
			t.Errorf("%s: want 400 field %s, got %#v", c.name, c.field, err)
		}
	}
}

func TestCleanBillAccountsInput(t *testing.T) {
	c1, c2, cust := uuid.New(), uuid.New(), uuid.New()
	empty := []uuid.UUID{}
	withNil := []uuid.UUID{c1, uuid.Nil}
	dupes := []uuid.UUID{c1, c2, c1}
	nilCust := uuid.Nil

	t.Run("omitted chargeIds and location", func(t *testing.T) {
		in := BillAccountsInput{ThroughDay: time.Now()}
		ids, err := cleanBillAccountsInput(&in)
		if err != nil || ids != nil || in.Location != time.UTC {
			t.Fatalf("got ids=%v err=%v loc=%v", ids, err, in.Location)
		}
	})

	t.Run("deduplicates valid chargeIds and accepts customerUserId", func(t *testing.T) {
		in := BillAccountsInput{ThroughDay: time.Now(), ChargeIDs: &dupes, CustomerUserID: &cust}
		ids, err := cleanBillAccountsInput(&in)
		if err != nil || len(ids) != 2 || ids[0] != c1 || ids[1] != c2 {
			t.Fatalf("got ids=%v err=%v", ids, err)
		}
	})

	for _, tc := range []struct {
		name  string
		in    BillAccountsInput
		field string
	}{
		{"empty chargeIds", BillAccountsInput{ChargeIDs: &empty}, "chargeIds"},
		{"nil uuid in chargeIds", BillAccountsInput{ChargeIDs: &withNil}, "chargeIds"},
		{"nil customerUserId", BillAccountsInput{CustomerUserID: &nilCust}, "customerUserId"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := cleanBillAccountsInput(&tc.in)
			e, ok := err.(*Error)
			if !ok || e.Status != 400 || e.Field != tc.field {
				t.Fatalf("want 400 field %s, got %#v", tc.field, err)
			}
		})
	}
}
