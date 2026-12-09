package fields

import (
	"errors"
	"fmt"
	"strings"
	"unicode"
)

// ErrSensitiveField is wrapped by SensitiveFieldError when a custom field name or key
// attempts to collect prohibited sensitive personal data (SSN or credit card numbers).
var ErrSensitiveField = errors.New("custom field cannot collect sensitive data")

// SensitiveFieldError explains why a custom field label or key was rejected.
type SensitiveFieldError struct {
	Category string
	Message  string
}

func (e *SensitiveFieldError) Error() string { return e.Message }
func (e *SensitiveFieldError) Unwrap() error { return ErrSensitiveField }

// InputError identifies a specific custom field input row and property that failed validation
// (for example, field.0.label) while wrapping the underlying domain error.
type InputError struct {
	Index   int
	Field   string
	Message string
	Err     error
}

func (e *InputError) Error() string { return e.Message }
func (e *InputError) Unwrap() error { return e.Err }

// FieldPath returns the indexed form-error key expected by the admin editors (for example, "field.0.label").
func (e *InputError) FieldPath() string {
	return fmt.Sprintf("field.%d.%s", e.Index, e.Field)
}

var (
	ssnTokens = map[string]bool{
		"ssn":                  true,
		"ssns":                 true,
		"ssnid":                true,
		"ssnnumber":            true,
		"ssnnum":               true,
		"ssnno":                true,
		"socialsecurity":       true,
		"socialsecuritynumber": true,
		"socialsecuritynum":    true,
		"socialsecurityno":     true,
		"socialsecurityid":     true,
		"ssnumber":             true,
		"ssnum":                true,
		"ssno":                 true,
	}

	ssnSequences = [][]string{
		{"social", "security"},
		{"ss", "number"},
		{"ss", "num"},
		{"ss", "no"},
		{"ss", "#"},
		{"ss", "id"},
	}

	cardTokens = map[string]bool{
		"creditcard":           true,
		"creditcards":          true,
		"creditcardnumber":     true,
		"creditcardnum":        true,
		"creditcardno":         true,
		"debitcard":            true,
		"debitcards":           true,
		"debitcardnumber":      true,
		"debitcardnum":         true,
		"debitcardno":          true,
		"cardnumber":           true,
		"cardnumbers":          true,
		"cardnum":              true,
		"cvv":                  true,
		"cvv2":                 true,
		"cvc":                  true,
		"cvc2":                 true,
		"cardsecuritycode":     true,
		"cardverificationcode": true,
		"cardverificationvalue": true,
	}

	cardSequences = [][]string{
		{"credit", "card"},
		{"debit", "card"},
		{"payment", "card"},
		{"card", "number"},
		{"card", "num"},
		{"card", "no"},
		{"card", "security", "code"},
		{"card", "verification"},
	}
)

// ValidateCustomFieldName rejects custom field labels or keys that collect Social Security
// numbers or credit card numbers. It uses token/word-boundary matching so ordinary harbor
// terms such as "Vessel length", "Class", "Pass number", "Harbor card", or "Credit balance"
// are allowed.
func ValidateCustomFieldName(label, key string) error {
	for _, candidate := range []string{label, key} {
		if strings.TrimSpace(candidate) == "" {
			continue
		}
		tokens := tokenizeFieldName(candidate)
		if err := matchSensitiveTokens(tokens); err != nil {
			return err
		}
	}
	return nil
}

func matchSensitiveTokens(tokens []string) error {
	for _, tok := range tokens {
		if ssnTokens[tok] {
			return &SensitiveFieldError{
				Category: "ssn",
				Message:  "Custom fields cannot collect Social Security numbers.",
			}
		}
		if cardTokens[tok] {
			return &SensitiveFieldError{
				Category: "credit_card",
				Message:  "Custom fields cannot collect credit card numbers.",
			}
		}
	}
	for _, seq := range ssnSequences {
		if hasTokenSequence(tokens, seq) {
			return &SensitiveFieldError{
				Category: "ssn",
				Message:  "Custom fields cannot collect Social Security numbers.",
			}
		}
	}
	for _, seq := range cardSequences {
		if hasTokenSequence(tokens, seq) {
			return &SensitiveFieldError{
				Category: "credit_card",
				Message:  "Custom fields cannot collect credit card numbers.",
			}
		}
	}
	return nil
}

func hasTokenSequence(tokens, seq []string) bool {
	if len(seq) == 0 || len(tokens) < len(seq) {
		return false
	}
	for i := 0; i <= len(tokens)-len(seq); i++ {
		matched := true
		for j := range seq {
			if tokens[i+j] != seq[j] {
				matched = false
				break
			}
		}
		if matched {
			return true
		}
	}
	return false
}

// tokenizeFieldName splits camelCase/PascalCase boundaries, collapses dot-separated
// initialisms (such as "S.S.N." -> "ssn" and "S.S.#" -> "ss#"), and returns lowercase
// alphanumeric tokens plus "#" as a standalone token.
func tokenizeFieldName(raw string) []string {
	split := splitCamelCase(raw)
	collapsed := collapseDottedInitials(strings.ToLower(split))

	var tokens []string
	var cur strings.Builder
	flush := func() {
		if cur.Len() > 0 {
			tokens = append(tokens, cur.String())
			cur.Reset()
		}
	}
	for _, r := range collapsed {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			cur.WriteRune(r)
		case r == '#':
			flush()
			tokens = append(tokens, "#")
		default:
			flush()
		}
	}
	flush()
	return tokens
}

func splitCamelCase(s string) string {
	runes := []rune(s)
	if len(runes) < 2 {
		return s
	}
	var out strings.Builder
	out.Grow(len(s) + 4)
	for i, r := range runes {
		if i > 0 && unicode.IsUpper(r) {
			prev := runes[i-1]
			nextLower := i+1 < len(runes) && unicode.IsLower(runes[i+1])
			if unicode.IsLower(prev) || unicode.IsDigit(prev) || (unicode.IsUpper(prev) && nextLower) {
				out.WriteByte(' ')
			}
		}
		out.WriteRune(r)
	}
	return out.String()
}

func collapseDottedInitials(s string) string {
	b := []byte(s)
	isASCIILetter := func(c byte) bool { return c >= 'a' && c <= 'z' }
	isASCIIAlnum := func(c byte) bool { return isASCIILetter(c) || (c >= '0' && c <= '9') }

	var out strings.Builder
	out.Grow(len(b))
	i := 0
	for i < len(b) {
		atBoundary := i == 0 || !isASCIIAlnum(b[i-1])
		if atBoundary && isASCIILetter(b[i]) && i+2 < len(b) && b[i+1] == '.' && isASCIILetter(b[i+2]) {
			// Walk chained ".<letter>" segments where each segment is a single letter.
			j := i
			var letters []byte
			for j < len(b) && isASCIILetter(b[j]) {
				if j+1 < len(b) && isASCIIAlnum(b[j+1]) {
					// Not a single-letter segment; abort collapse.
					letters = nil
					break
				}
				letters = append(letters, b[j])
				if j+1 < len(b) && b[j+1] == '.' {
					j += 2
					if j < len(b) && isASCIILetter(b[j]) {
						continue
					}
					break
				}
				j++
				break
			}
			if len(letters) >= 2 {
				out.Write(letters)
				i = j
				continue
			}
		}
		out.WriteByte(b[i])
		i++
	}
	return out.String()
}
