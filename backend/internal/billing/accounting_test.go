package billing

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestReportRange(t *testing.T) {
	start, end, zone, err := ReportRange("2026-01-01", "2026-01-31", "America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	if zone != "America/New_York" || start.UTC().Format(time.RFC3339) != "2026-01-01T05:00:00Z" ||
		end.UTC().Format(time.RFC3339) != "2026-02-01T05:00:00Z" {
		t.Fatalf("range: %s %s %s", start.UTC(), end.UTC(), zone)
	}
	if _, _, z, err := ReportRange("2026-03-05", "2026-03-05", ""); err != nil || z != "UTC" {
		t.Fatalf("one day, default zone: %v %s", err, z)
	}
	for _, c := range [][3]string{{"2026-02-01", "2026-01-01", ""}, {"nope", "2026-01-01", ""}, {"2026-01-01", "2026-01-02", "Mars/Base"}} {
		if _, _, _, err := ReportRange(c[0], c[1], c[2]); err != ErrBadRange {
			t.Fatalf("%v: want ErrBadRange, got %v", c, err)
		}
	}
}

func TestSummarizeEarned(t *testing.T) {
	collected := []ReportLine{
		{GLCode: "4000", Method: "card", AmountCents: 10000},
		{GLCode: "4000", Method: "us_bank_account", AmountCents: 5000, Clearing: true},
		{GLCode: "6000", Method: "check", AmountCents: 2000},
	}
	refunded := []ReportLine{{GLCode: "6000", Method: "check", AmountCents: 2000}}
	r := SummarizeEarned(collected, refunded, map[string]string{"4000": "Moorings"})
	if r.CollectedCents != 17000 || r.RefundedCents != 2000 || r.NetCents != 15000 || r.ClearingCents != 5000 {
		t.Fatalf("totals: %+v", r)
	}
	if len(r.ByGLCode) != 2 || r.ByGLCode[0].GLCode != "4000" || r.ByGLCode[0].Description != "Moorings" ||
		r.ByGLCode[0].NetCents != 15000 || r.ByGLCode[1].NetCents != 0 || r.ByGLCode[1].RefundedCents != 2000 {
		t.Fatalf("by GL: %+v", r.ByGLCode)
	}
	if len(r.ByMethod) != 3 || r.ByMethod[0].Method != "card" || r.ByMethod[2].Method != "check" || r.ByMethod[2].NetCents != 0 {
		t.Fatalf("by method: %+v", r.ByMethod)
	}
}

func TestSummarizeOwed(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	a, b := uuid.New(), uuid.New()
	lines := []ReportLine{
		{HolderUserID: a, HolderEmail: "a@x", GLCode: "4000", AmountCents: 100, At: now.AddDate(0, 0, -100)},
		{HolderUserID: a, HolderEmail: "a@x", GLCode: "6000", AmountCents: 200, At: now.AddDate(0, 0, -45)},
		{HolderUserID: b, HolderEmail: "b@x", GLCode: "4000", AmountCents: 400, At: now.AddDate(0, 0, -5)},
		{HolderUserID: b, HolderEmail: "b@x", GLCode: "4000", AmountCents: 800, At: now.AddDate(0, 0, -75)},
	}
	r := SummarizeOwed(lines, now, nil)
	if r.TotalCents != 1500 {
		t.Fatalf("total: %d", r.TotalCents)
	}
	if r.Aging != (Aging{CurrentCents: 400, Days31To60Cents: 200, Days61To90Cents: 800, Over90Cents: 100}) {
		t.Fatalf("aging: %+v", r.Aging)
	}
	if len(r.ByGLCode) != 2 || r.ByGLCode[0].OwedCents != 1300 || r.ByGLCode[1].OwedCents != 200 {
		t.Fatalf("by GL: %+v", r.ByGLCode)
	}
	if len(r.ByHolder) != 2 || r.ByHolder[0].HolderUserID != b || r.ByHolder[0].OwedCents != 1200 ||
		r.ByHolder[0].Lines != 2 || !r.ByHolder[0].OldestAt.Equal(now.AddDate(0, 0, -75)) {
		t.Fatalf("by holder: %+v", r.ByHolder)
	}
	if r.Lines[0].AgeDays != 100 || r.Lines[2].AgeDays != 5 {
		t.Fatalf("ages: %+v", r.Lines)
	}
}
