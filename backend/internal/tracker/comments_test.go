package tracker

import (
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// The emails of the tracker (#303): a feature shows its two parts, a long text is cut with a
// mark, and each email links to the item.
func TestTrackerEmails(t *testing.T) {
	it := Item{GetTrackerItemByNumberRow: gen.GetTrackerItemByNumberRow{
		Number: 12, Kind: "feature", Title: "Export", WhatItDoes: "Exports the list.", HowItDoesIt: strings.Repeat("a", maxEmailText+10),
	}}
	subject, text, html := NewItemEmail("https://pierkeeper.com", "ops@harbor.app", it)
	if subject != "PierKeeper tracker: new feature request 12: Export" {
		t.Fatalf("subject %q", subject)
	}
	for _, s := range []string{"What it does: Exports the list.", "How it does it: aaa", "a …", "https://pierkeeper.com/admin/tracker/12"} {
		if !strings.Contains(text, s) {
			t.Fatalf("the text does not say %q", s)
		}
	}
	if strings.Contains(text, strings.Repeat("a", maxEmailText+1)) {
		t.Fatal("the long text is not cut")
	}
	if !strings.Contains(html, "Open item 12") {
		t.Fatal("the HTML has no button")
	}
	subject, text, _ = NewCommentEmail("https://pierkeeper.com", "ann@harbor.app", it, "One.\n\nTwo.")
	if subject != "PierKeeper tracker: new comment on 12: Export" || !strings.Contains(text, "One.\n\nTwo.") {
		t.Fatalf("comment email: %q\n%s", subject, text)
	}
}
