package auth

import (
	"strings"
	"testing"
	"time"
)

func TestTOTP_RFC6238VectorAndWindow(t *testing.T) {
	// RFC 6238 Appendix B test secret (ASCII "12345678901234567890" -> base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ).
	secret := "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	at59 := time.Unix(59, 0).UTC()
	code, err := TOTPCodeAt(secret, at59)
	if err != nil {
		t.Fatalf("TOTPCodeAt: %v", err)
	}
	// RFC 6238 8-digit SHA1 value at T=59 is 94287082 -> 6-digit suffix is 287082.
	if code != "287082" {
		t.Fatalf("got %q, want 287082", code)
	}

	if !ValidateTOTP(secret, code, at59) {
		t.Fatal("expected exact window match to validate")
	}
	if !ValidateTOTP(secret, code, at59.Add(29*time.Second)) {
		t.Fatal("expected +1 step skew to validate")
	}
	if ValidateTOTP(secret, code, at59.Add(90*time.Second)) {
		t.Fatal("expected +3 step skew to fail")
	}
	if ValidateTOTP(secret, "00000", at59) {
		t.Fatal("expected wrong length code to fail")
	}
}

func TestBuildOTPAuthURI(t *testing.T) {
	secret, err := GenerateTOTPSecret()
	if err != nil {
		t.Fatalf("GenerateTOTPSecret: %v", err)
	}
	uri := BuildOTPAuthURI("PierKeeper", "harbor@example.com", secret)
	if !strings.HasPrefix(uri, "otpauth://totp/PierKeeper:harbor@example.com?") {
		t.Fatalf("unexpected uri: %s", uri)
	}
	if !strings.Contains(uri, "secret="+secret) {
		t.Fatalf("uri missing secret: %s", uri)
	}
}
