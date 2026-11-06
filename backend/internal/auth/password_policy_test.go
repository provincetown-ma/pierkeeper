package auth

import (
	"context"
	"errors"
	"testing"

	"github.com/alexedwards/argon2id"
	"github.com/google/uuid"
)

func TestHashRejectsShortPasswords(t *testing.T) {
	for _, password := range []string{"", "123456789", "ééééééééé"} {
		if hash, err := Hash(password); !errors.Is(err, ErrWeakPassword) || hash != "" {
			t.Fatalf("%d characters: hash=%q err=%v", len([]rune(password)), hash, err)
		}
	}
}

func TestHashAcceptsMinimumPassword(t *testing.T) {
	for _, password := range []string{"1234567890", "éééééééééé"} {
		hash, err := Hash(password)
		if err != nil {
			t.Fatal(err)
		}
		if ok, err := Verify(password, hash); err != nil || !ok {
			t.Fatalf("minimum password did not verify: %v", err)
		}
	}
}

func TestVerifyAllowsExistingShortPassword(t *testing.T) {
	// Existing credentials still work. The minimum applies when choosing a password.
	hash, err := argon2id.CreateHash("old", argon2id.DefaultParams)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := Verify("old", hash); err != nil || !ok {
		t.Fatalf("existing credential rejected: %v", err)
	}
}

func TestWeakPasswordDoesNotAccessStorage(t *testing.T) {
	// A nil store proves neither flow creates an account or consumes a reset token.
	svc := NewService(nil, nil, nil, nil)
	if _, err := svc.Register(context.Background(), uuid.New(), "town.example", "person@example.com", "short", "Person"); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("register: %v", err)
	}
	if _, _, err := svc.SetPasswordFor(context.Background(), "unconsumed-token", "short"); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("reset: %v", err)
	}
}
