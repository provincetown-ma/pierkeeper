package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
)

var (
	ErrMFAKeyMissing = errors.New("MFA encryption key is not configured")
	ErrMFACiphertext = errors.New("invalid MFA secret ciphertext")
)

// ParseMFAKey decodes a base64-encoded 32-byte AES-256 key. When raw is empty and
// production is false, it derives a deterministic local development/test key.
func ParseMFAKey(raw string, production bool) ([]byte, error) {
	if raw == "" {
		if production {
			return nil, ErrMFAKeyMissing
		}
		sum := sha256.Sum256([]byte("pierkeeper-dev-mfa-key-v1"))
		return sum[:], nil
	}
	key, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		key, err = base64.RawStdEncoding.DecodeString(raw)
		if err != nil {
			return nil, fmt.Errorf("decode MFA key: %w", err)
		}
	}
	if len(key) != 32 {
		return nil, fmt.Errorf("MFA key must be 32 bytes, got %d", len(key))
	}
	return key, nil
}

// EncryptMFASecret encrypts plaintext using AES-256-GCM with a random 12-byte nonce
// prepended to the ciphertext.
func EncryptMFASecret(key, plaintext []byte) ([]byte, error) {
	if len(key) != 32 {
		return nil, ErrMFAKeyMissing
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plaintext, nil), nil
}

// DecryptMFASecret decrypts ciphertext produced by EncryptMFASecret.
func DecryptMFASecret(key, ciphertext []byte) ([]byte, error) {
	if len(key) != 32 {
		return nil, ErrMFAKeyMissing
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	ns := gcm.NonceSize()
	if len(ciphertext) < ns {
		return nil, ErrMFACiphertext
	}
	plain, err := gcm.Open(nil, ciphertext[:ns], ciphertext[ns:], nil)
	if err != nil {
		return nil, ErrMFACiphertext
	}
	return plain, nil
}
