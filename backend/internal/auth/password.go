package auth

import (
	"errors"
	"unicode/utf8"

	"github.com/alexedwards/argon2id"
)

// ErrWeakPassword rejects new passwords shorter than the API minimum.
var ErrWeakPassword = errors.New("password must contain at least 10 characters")

// Hash enforces the API's minimum before creating an argon2id password hash.
func Hash(password string) (string, error) {
	if utf8.RuneCountInString(password) < 10 {
		return "", ErrWeakPassword
	}
	return argon2id.CreateHash(password, argon2id.DefaultParams)
}

// Verify reports whether password matches the encoded hash. An empty hash
// (unclaimed account) never verifies.
func Verify(password, encodedHash string) (bool, error) {
	if encodedHash == "" {
		return false, nil
	}
	return argon2id.ComparePasswordAndHash(password, encodedHash)
}
