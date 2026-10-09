package applications

import "testing"

func TestAppEventSummary(t *testing.T) {
	s := func(v string) *string { return &v }
	cases := []struct {
		from              *string
		to, actorKind     string
		wantKind, wantSum string
	}{
		{nil, StatusSubmitted, "applicant", "application.submitted", "Jane Doe applied for a Kayak rack permit"},
		{nil, StatusWaitlisted, "applicant", "application.submitted", "Jane Doe applied for a Kayak rack permit and joined the waitlist"},
		{nil, StatusSubmitted, "admin", "application.issued", "Pat Lee issued a Kayak rack permit in person to Jane Doe"},
		{s(StatusSubmitted), StatusGranted, "admin", "application.status", "Pat Lee approved Jane Doe's Kayak rack permit (K-7)"},
		{s(StatusProposed), StatusGranted, "applicant", "application.status", "Jane Doe accepted the proposed change and got the Kayak rack permit (K-7)"},
		{s(StatusAwaitingApplicant), StatusUnderReview, "system", "application.status", "Jane Doe's Kayak rack application is back under review"},
		{s(StatusWaitlisted), StatusOffered, "system", "system.waitlist_offer", "Offered Jane Doe a Kayak rack permit from the waitlist"},
		{s(StatusOffered), StatusWaitlisted, "applicant", "application.status", "Jane Doe declined the offer and stays on the Kayak rack waitlist"},
		{s(StatusOffered), StatusWithdrawn, "applicant", "application.status", "Jane Doe declined the offer and left the Kayak rack waitlist"},
		{s(StatusSubmitted), StatusAwaitingApplicant, "admin", "application.status", "Pat Lee asked Jane Doe for more information about the Kayak rack application"},
		{s(StatusSubmitted), StatusRejected, "admin", "application.status", "Pat Lee rejected Jane Doe's Kayak rack application"},
	}
	for _, c := range cases {
		actor := "Pat Lee"
		if c.actorKind == "applicant" {
			actor = "Jane Doe"
		}
		k, sum := appEventSummary(c.from, c.to, c.actorKind, actor, "Jane Doe", "Kayak rack", "K-7")
		if k != c.wantKind || sum != c.wantSum {
			t.Errorf("%v→%s by %s: got %s %q, want %s %q", c.from, c.to, c.actorKind, k, sum, c.wantKind, c.wantSum)
		}
	}
}
