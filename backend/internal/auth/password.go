package auth

import "github.com/alexedwards/argon2id"

// Hash returns an argon2id encoded hash for the password.
func Hash(password string) (string, error) {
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
