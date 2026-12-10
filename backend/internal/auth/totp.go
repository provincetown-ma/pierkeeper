package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1" // #nosec G505 -- RFC 6238 TOTP defaults to HMAC-SHA1 for authenticator app compatibility
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	totpPeriod = 30
	totpDigits = 6
)

var base32NoPad = base32.StdEncoding.WithPadding(base32.NoPadding)

// GenerateTOTPSecret returns a 20-byte random secret encoded as unpadded uppercase base32.
func GenerateTOTPSecret() (string, error) {
	buf := make([]byte, 20)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base32NoPad.EncodeToString(buf), nil
}

// BuildOTPAuthURI builds an otpauth://totp/... URI for authenticator apps.
func BuildOTPAuthURI(issuer, account, secret string) string {
	label := url.PathEscape(issuer)
	if account != "" {
		label = url.PathEscape(issuer) + ":" + url.PathEscape(account)
	}
	q := url.Values{}
	q.Set("secret", strings.ToUpper(strings.TrimSpace(secret)))
	q.Set("issuer", issuer)
	q.Set("algorithm", "SHA1")
	q.Set("digits", "6")
	q.Set("period", "30")
	return "otpauth://totp/" + label + "?" + q.Encode()
}

// TOTPCodeAt computes the 6-digit RFC 6238 TOTP code for secret at timestamp t.
func TOTPCodeAt(secret string, t time.Time) (string, error) {
	norm := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(secret), " ", ""))
	key, err := base32NoPad.DecodeString(norm)
	if err != nil {
		return "", fmt.Errorf("decode totp secret: %w", err)
	}
	counter := uint64(t.Unix() / totpPeriod)
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], counter)
	mac := hmac.New(sha1.New, key)
	mac.Write(msg[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	code := (uint32(sum[offset]&0x7f) << 24) |
		(uint32(sum[offset+1]) << 16) |
		(uint32(sum[offset+2]) << 8) |
		uint32(sum[offset+3])
	otp := code % 1_000_000
	return fmt.Sprintf("%06d", otp), nil
}

// ValidateTOTP verifies a 6-digit code against secret allowing +/- 1 time step (30s).
func ValidateTOTP(secret, code string, now time.Time) bool {
	clean := strings.TrimSpace(code)
	if len(clean) != totpDigits {
		return false
	}
	for _, offset := range []time.Duration{-totpPeriod * time.Second, 0, totpPeriod * time.Second} {
		expected, err := TOTPCodeAt(secret, now.Add(offset))
		if err != nil {
			return false
		}
		if subtle.ConstantTimeCompare([]byte(clean), []byte(expected)) == 1 {
			return true
		}
	}
	return false
}
