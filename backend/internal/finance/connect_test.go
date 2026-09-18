package finance

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
)

// A nil provider means the server has no Stripe keys: Connect must refuse with
// ErrNotConfigured (→ 503) BEFORE touching the store or creating anything.
func TestConnectNotConfigured(t *testing.T) {
	s := &Service{store: nil, provider: nil}
	if _, err := s.Connect(context.Background(), uuid.New(), "Town", "http://x/r", "http://x/ret"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("want ErrNotConfigured, got %v", err)
	}
}
