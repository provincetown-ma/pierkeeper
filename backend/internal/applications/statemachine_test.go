package applications

import "testing"

func TestTransitions(t *testing.T) {
	ok := func(f, to string) {
		if !CanTransition(f, to) {
			t.Fatalf("expected %s->%s allowed", f, to)
		}
	}
	no := func(f, to string) {
		if CanTransition(f, to) {
			t.Fatalf("expected %s->%s rejected", f, to)
		}
	}
	ok("submitted", "under_review")
	ok("submitted", "approved")
	ok("submitted", "granted") // single terminal Approve = grant directly from submitted
	ok("submitted", "rejected")
	ok("submitted", "withdrawn")
	ok("under_review", "approved")
	ok("under_review", "granted") // HM can place-and-grant a mooring directly from review
	ok("under_review", "rejected")
	ok("under_review", "withdrawn")
	ok("approved", "granted")
	ok("approved", "rejected")
	no("approved", "withdrawn")
	no("granted", "rejected")
	no("rejected", "approved")
	no("withdrawn", "submitted")

	// Slice 2 waitlist/offer cycle — legal transitions.
	ok("submitted", "waitlisted")
	ok("under_review", "waitlisted")
	ok("waitlisted", "offered")
	ok("offered", "granted")    // non-mooring accept
	ok("offered", "approved")   // mooring accept
	ok("offered", "waitlisted") // decline-stay
	ok("offered", "withdrawn")  // decline-leave
	// Illegal.
	no("waitlisted", "granted")
	no("offered", "proposed")

	// Phase 2 awaiting_applicant (request-info) — legal transitions.
	ok("submitted", "awaiting_applicant")
	ok("under_review", "awaiting_applicant")
	ok("awaiting_applicant", "under_review") // applicant reply bounces it back
	ok("awaiting_applicant", "approved")
	ok("awaiting_applicant", "rejected")
	ok("awaiting_applicant", "waitlisted")
	ok("awaiting_applicant", "withdrawn")
	// Illegal: can't request info from a terminal/granted state, and can't grant directly.
	no("granted", "awaiting_applicant")
	no("rejected", "awaiting_applicant")
	no("awaiting_applicant", "granted")
}
