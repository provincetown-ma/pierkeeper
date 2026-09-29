package finance

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// notifyRefunded fires only when a payment actually flipped to refunded, and an unwired
// service is a safe no-op.
func TestNotifyRefundedFiresOnlyWhenApplied(t *testing.T) {
	s := &Service{}
	tid, pid := uuid.New(), uuid.New()

	s.notifyRefunded(context.Background(), tid, pid, true) // unwired: must not panic

	var got []uuid.UUID
	s.SetRefundNotifier(func(_ context.Context, gotTenant, gotPayment uuid.UUID) {
		if gotTenant != tid {
			t.Fatalf("tenant: got %s want %s", gotTenant, tid)
		}
		got = append(got, gotPayment)
	})
	s.notifyRefunded(context.Background(), tid, pid, false)
	if len(got) != 0 {
		t.Fatalf("applied=false must not notify, got %v", got)
	}
	s.notifyRefunded(context.Background(), tid, pid, true)
	if len(got) != 1 || got[0] != pid {
		t.Fatalf("applied=true must notify once with the payment id, got %v", got)
	}
}
