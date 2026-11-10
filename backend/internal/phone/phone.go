// Package phone turns a phone number the way a person types it into E.164, and back to a
// readable form. The server decides what is valid (convention 6); the web has the same rules
// only for an early hint.
package phone

import (
	"errors"
	"regexp"
	"strings"
)

// ErrInvalid means the text is not a phone number we accept.
var ErrInvalid = errors.New("Enter a 10-digit phone number, for example 508-555-0142.")

var (
	stripper = regexp.MustCompile(`[\s.\-()]`)
	digits   = regexp.MustCompile(`^[0-9]+$`)
	e164     = regexp.MustCompile(`^\+[1-9][0-9]{7,14}$`)
	nanp     = regexp.MustCompile(`^[2-9][0-9]{2}[2-9][0-9]{6}$`)
)

// Normalize returns the E.164 form. A US or Canadian number has 10 digits (or 11 with a leading
// 1); its area code and exchange start with 2 to 9. A number with a leading "+" keeps its
// country code and needs 8 to 15 digits.
func Normalize(s string) (string, error) {
	t := stripper.ReplaceAllString(strings.TrimSpace(s), "")
	if t == "" {
		return "", ErrInvalid
	}
	if strings.HasPrefix(t, "+") {
		if !e164.MatchString(t) {
			return "", ErrInvalid
		}
		return t, nil
	}
	if !digits.MatchString(t) {
		return "", ErrInvalid
	}
	if len(t) == 11 && t[0] == '1' {
		t = t[1:]
	}
	if !nanp.MatchString(t) {
		return "", ErrInvalid
	}
	return "+1" + t, nil
}

// Format shows a stored number to a person. A US or Canadian number reads (508) 555-0142.
// Any other value comes back as it is stored.
func Format(e string) string {
	if len(e) == 12 && strings.HasPrefix(e, "+1") && digits.MatchString(e[1:]) {
		return "(" + e[2:5] + ") " + e[5:8] + "-" + e[8:]
	}
	return e
}
