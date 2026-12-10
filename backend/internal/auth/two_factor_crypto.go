package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
)

// twoFactorKeyVersion is the version of TWO_FACTOR_ENCRYPTION_KEY that encrypts new secrets.
// A later key rotation adds version 2 and re-encrypts the rows of version 1.
const twoFactorKeyVersion = 1

var (
	// ErrTwoFactorKeyMissing stops the server on a Railway deployment without the key.
	ErrTwoFactorKeyMissing = errors.New("TWO_FACTOR_ENCRYPTION_KEY is not set: every Railway deployment needs its own key")
	errTwoFactorCiphertext = errors.New("two-factor secret cannot be decrypted")
)

// LoadTwoFactorKey decodes TWO_FACTOR_ENCRYPTION_KEY (base64, 32 bytes). On a Railway
// deployment an empty value is an error, so the server does not start. Outside Railway an
// empty value makes a random key for this process only: there is never a fixed key in git,
// and secrets saved with a random key stop working when the process ends.
func LoadTwoFactorKey(raw string, railway bool) ([]byte, error) {
	if raw == "" {
		if railway {
			return nil, ErrTwoFactorKeyMissing
		}
		key := make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return nil, err
		}
		slog.Warn("auth: TWO_FACTOR_ENCRYPTION_KEY is not set; using a random key for this process")
		return key, nil
	}
	key, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, fmt.Errorf("TWO_FACTOR_ENCRYPTION_KEY is not base64: %w", err)
	}
	if len(key) != 32 {
		return nil, fmt.Errorf("TWO_FACTOR_ENCRYPTION_KEY must be 32 bytes, got %d", len(key))
	}
	return key, nil
}

// secretAAD binds a ciphertext to its person, so a secret copied to another row does not open.
func secretAAD(identityID uuid.UUID) []byte {
	return append([]byte("pierkeeper-totp-v1:"), identityID[:]...)
}

// sealSecret encrypts plaintext with AES-256-GCM. The random 12-byte nonce comes first.
func sealSecret(key []byte, identityID uuid.UUID, plaintext []byte) ([]byte, error) {
	gcm, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plaintext, secretAAD(identityID)), nil
}

// openSecret decrypts a value from sealSecret.
func openSecret(key []byte, identityID uuid.UUID, sealed []byte) ([]byte, error) {
	gcm, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	if len(sealed) < gcm.NonceSize() {
		return nil, errTwoFactorCiphertext
	}
	plain, err := gcm.Open(nil, sealed[:gcm.NonceSize()], sealed[gcm.NonceSize():], secretAAD(identityID))
	if err != nil {
		return nil, errTwoFactorCiphertext
	}
	return plain, nil
}

func newGCM(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, ErrTwoFactorKeyMissing
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
