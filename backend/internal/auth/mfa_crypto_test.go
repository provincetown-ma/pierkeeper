package auth

import (
	"bytes"
	"encoding/base64"
	"testing"
)

func TestMFACrypto_RoundTripAndTamper(t *testing.T) {
	rawKey := bytes.Repeat([]byte{0x42}, 32)
	key, err := ParseMFAKey(base64.StdEncoding.EncodeToString(rawKey), true)
	if err != nil {
		t.Fatalf("ParseMFAKey: %v", err)
	}
	secret := []byte("JBSWY3DPEHPK3PXP")
	c1, err := EncryptMFASecret(key, secret)
	if err != nil {
		t.Fatalf("EncryptMFASecret: %v", err)
	}
	c2, err := EncryptMFASecret(key, secret)
	if err != nil {
		t.Fatalf("EncryptMFASecret 2: %v", err)
	}
	if bytes.Equal(c1, c2) {
		t.Fatal("expected unique nonces to produce distinct ciphertexts")
	}
	got, err := DecryptMFASecret(key, c1)
	if err != nil {
		t.Fatalf("DecryptMFASecret: %v", err)
	}
	if !bytes.Equal(got, secret) {
		t.Fatalf("got %q, want %q", got, secret)
	}

	c1[len(c1)-1] ^= 0xff
	if _, err := DecryptMFASecret(key, c1); err == nil {
		t.Fatal("expected tampered ciphertext to fail")
	}
}

func TestParseMFAKey_ProductionRequiresKey(t *testing.T) {
	if _, err := ParseMFAKey("", true); err != ErrMFAKeyMissing {
		t.Fatalf("got %v, want ErrMFAKeyMissing", err)
	}
	k, err := ParseMFAKey("", false)
	if err != nil || len(k) != 32 {
		t.Fatalf("expected 32-byte dev fallback key, got len=%d err=%v", len(k), err)
	}
}

func TestParseMFAKey_EdgeCases(t *testing.T) {
	rawKey := bytes.Repeat([]byte{0x11}, 32)
	k, err := ParseMFAKey(base64.RawStdEncoding.EncodeToString(rawKey), true)
	if err != nil || len(k) != 32 {
		t.Fatalf("expected RawStdEncoding key to parse, got err=%v", err)
	}
	if _, err := ParseMFAKey("!!!not-base64!!!", true); err == nil {
		t.Fatal("expected invalid base64 error")
	}
	if _, err := ParseMFAKey(base64.StdEncoding.EncodeToString([]byte("short")), true); err == nil {
		t.Fatal("expected wrong key length error")
	}
	if _, err := EncryptMFASecret([]byte("short"), []byte("secret")); err != ErrMFAKeyMissing {
		t.Fatalf("expected ErrMFAKeyMissing on encrypt, got %v", err)
	}
	if _, err := DecryptMFASecret([]byte("short"), []byte("cipher")); err != ErrMFAKeyMissing {
		t.Fatalf("expected ErrMFAKeyMissing on decrypt, got %v", err)
	}
	if _, err := DecryptMFASecret(rawKey, []byte("tiny")); err != ErrMFACiphertext {
		t.Fatalf("expected ErrMFACiphertext on short ciphertext, got %v", err)
	}
}
