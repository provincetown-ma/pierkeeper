package billing

import (
	"errors"
	"testing"
)

func TestRetryOnLockOrder(t *testing.T) {
	calls := 0
	err := RetryOnLockOrder(func() error {
		calls++
		if calls < 2 {
			return ErrLockOrderChanged
		}
		return nil
	})
	if err != nil || calls != 2 {
		t.Fatalf("one retry then success: calls=%d err=%v", calls, err)
	}
	calls = 0
	err = RetryOnLockOrder(func() error { calls++; return ErrLockOrderChanged })
	if !errors.Is(err, ErrLockOrderChanged) || calls != 3 {
		t.Fatalf("gives up after 3 runs: calls=%d err=%v", calls, err)
	}
	other := errors.New("boom")
	calls = 0
	if err := RetryOnLockOrder(func() error { calls++; return other }); err != other || calls != 1 {
		t.Fatalf("another error is not retried: calls=%d err=%v", calls, err)
	}
}
