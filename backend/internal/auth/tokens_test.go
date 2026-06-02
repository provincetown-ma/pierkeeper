package auth

import "testing"

func TestNewTokenIsRandomAndHashable(t *testing.T) {
	a, err := NewToken()
	if err != nil {
		t.Fatal(err)
	}
	b, _ := NewToken()
	if a == b {
		t.Fatal("tokens must be unique")
	}
	if len(a) < 32 {
		t.Fatalf("token too short: %d", len(a))
	}
	if HashToken(a) == a {
		t.Fatal("stored value must be a hash, not the raw token")
	}
	if HashToken(a) != HashToken(a) {
		t.Fatal("hash must be deterministic")
	}
}
