package auth

import (
	"crypto/rand"
	"fmt"
	"math/big"
	"strings"
)

// generate6DigitCode returns a random 6-digit code from crypto/rand.
func generate6DigitCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// maskEmail shows the first character and the domain: "j***@example.com".
func maskEmail(addr string) string {
	at := strings.IndexByte(addr, '@')
	if at <= 1 {
		return addr
	}
	return addr[:1] + "***" + addr[at:]
}

// maskPhone shows only the last four digits: "***1234".
func maskPhone(phone string) string {
	if len(phone) <= 4 {
		return phone
	}
	return "***" + phone[len(phone)-4:]
}
