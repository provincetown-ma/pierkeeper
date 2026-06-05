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
	ok("submitted", "rejected")
	ok("submitted", "withdrawn")
	ok("under_review", "approved")
	ok("under_review", "rejected")
	ok("under_review", "withdrawn")
	ok("approved", "granted")
	ok("approved", "rejected")
	no("approved", "withdrawn")
	no("granted", "rejected")
	no("rejected", "approved")
	no("withdrawn", "submitted")
	no("submitted", "granted")
}
