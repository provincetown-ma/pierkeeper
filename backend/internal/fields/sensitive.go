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
		"ssn":                   true,
		"ssns":                  true,
		"ssnid":                 true,
		"ssnnumber":             true,
		"ssnnumbers":            true,
		"ssnnum":                true,
		"ssnnums":               true,
		"ssnno":                 true,
		"ssnnos":                true,
		"socialsecurity":        true,
		"socialsecuritynumber":  true,
		"socialsecuritynumbers": true,
		"socialsecuritynum":     true,
		"socialsecuritynums":    true,
		"socialsecurityno":      true,
		"socialsecuritynos":     true,
		"socialsecurityid":      true,
		"socialsecuritycard":    true,
		"socialsecuritycards":   true,
		"ssnumber":              true,
		"ssnumbers":             true,
		"ssnum":                 true,
		"ssnums":                true,
		"ssno":                  true,
		"ssnos":                 true,
	}

	ssnSequences = [][]string{
		{"social", "security"},
		{"ss", "number"},
		{"ss", "numbers"},
		{"ss", "num"},
		{"ss", "no"},
		{"ss", "#"},
		{"ss", "id"},
		{"s", "s", "n"},
		{"s", "s", "n", "s"},
		{"s", "s", "#"},
		{"s", "s", "number"},
		{"s", "s", "numbers"},
		{"s", "s", "num"},
		{"s", "s", "no"},
		{"s", "s", "id"},
	}

	cardTokens = map[string]bool{
		"creditcard":            true,
		"creditcards":           true,
		"creditcardnumber":      true,
		"creditcardnumbers":     true,
		"creditcardnum":         true,
		"creditcardnums":        true,
		"creditcardno":          true,
		"creditcardnos":         true,
		"debitcard":             true,
		"debitcards":            true,
		"debitcardnumber":       true,
		"debitcardnumbers":      true,
		"debitcardnum":          true,
		"debitcardnums":         true,
		"debitcardno":           true,
		"debitcardnos":          true,
		"paymentcard":           true,
		"paymentcards":          true,
		"paymentcardnumber":     true,
		"paymentcardnumbers":    true,
		"cardnumber":            true,
		"cardnumbers":           true,
		"cardnum":               true,
		"cardnums":              true,
		"cvv":                   true,
		"cvv2":                  true,
		"cvc":                   true,
		"cvc2":                  true,
		"pan":                   true,
		"primaryaccountnumber":  true,
		"primaryaccountnumbers": true,
		"cardsecuritycode":      true,
		"cardverificationcode":  true,
		"cardverificationvalue": true,
	}

	cardSequences = [][]string{
		{"credit", "card"},
		{"credit", "cards"},
		{"debit", "card"},
		{"debit", "cards"},
		{"payment", "card"},
		{"payment", "cards"},
		{"card", "number"},
		{"card", "numbers"},
		{"card", "num"},
		{"card", "no"},
		{"card", "security", "code"},
		{"card", "verification"},
		{"primary", "account", "number"},
		{"primary", "account", "numbers"},
		{"primary", "account", "num"},
		{"primary", "account", "no"},
		{"primary", "account", "#"},
		{"c", "v", "v"},
		{"c", "v", "c"},
		{"p", "a", "n"},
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
		if isSSNToken(tok) {
			return &SensitiveFieldError{
				Category: "ssn",
				Message:  "Custom fields cannot collect Social Security numbers.",
			}
		}
		if isCardToken(tok) {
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

func isSSNToken(tok string) bool {
	if ssnTokens[tok] {
		return true
	}
	return strings.HasPrefix(tok, "ssn") || strings.Contains(tok, "socialsecurity")
}

func isCardToken(tok string) bool {
	if cardTokens[tok] {
		return true
	}
	for _, sub := range []string{"creditcard", "debitcard", "paymentcard", "cardnumber", "cardsecuritycode", "cardverification"} {
		if strings.Contains(tok, sub) {
			return true
		}
	}
	return false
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

// tokenizeFieldName strips Unicode format characters (such as zero-width spaces and soft hyphens),
// splits camelCase/PascalCase boundaries, collapses separated initialisms (such as "S.S.N.",
// "S. S. N.", "S-S-N", and "C-V-V"), and returns lowercase alphanumeric tokens plus "#" as a
// standalone token.
func tokenizeFieldName(raw string) []string {
	cleaned := stripFormatChars(raw)
	split := splitCamelCase(cleaned)
	collapsed := collapseSeparatedInitials(strings.ToLower(split))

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

// stripFormatChars removes Unicode Cf format characters (U+200B, U+00AD, U+200C, U+200D,
// U+FEFF, etc.) so words cannot be split across zero-width or soft-hyphen characters.
func stripFormatChars(s string) string {
	var out strings.Builder
	out.Grow(len(s))
	for _, r := range s {
		if unicode.Is(unicode.Cf, r) {
			continue
		}
		out.WriteRune(r)
	}
	return out.String()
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

// collapseSeparatedInitials collapses chains of 2 or more single ASCII letters joined by
// ".", "-", "_", or "/" (including optional spaces around the punctuation, such as "S. S. N."
// or "S-S-N") into a single token while keeping word boundaries intact.
func collapseSeparatedInitials(s string) string {
	b := []byte(s)
	isASCIILetter := func(c byte) bool { return c >= 'a' && c <= 'z' }
	isASCIIAlnum := func(c byte) bool { return isASCIILetter(c) || (c >= '0' && c <= '9') }
	isInitSep := func(c byte) bool { return c == '.' || c == '-' || c == '_' || c == '/' }

	var out strings.Builder
	out.Grow(len(b))
	i := 0
	for i < len(b) {
		atBoundary := i == 0 || !isASCIIAlnum(b[i-1])
		isSingle := isASCIILetter(b[i]) && (i+1 >= len(b) || !isASCIIAlnum(b[i+1]))
		if atBoundary && isSingle {
			letters := []byte{b[i]}
			end := i + 1
			for {
				k := end
				hasSep := false
				for k < len(b) && (isInitSep(b[k]) || b[k] == ' ') {
					if isInitSep(b[k]) {
						hasSep = true
					}
					k++
				}
				if !hasSep || k >= len(b) || !isASCIILetter(b[k]) {
					break
				}
				if k+1 < len(b) && isASCIIAlnum(b[k+1]) {
					break
				}
				letters = append(letters, b[k])
				end = k + 1
			}
			if len(letters) >= 2 {
				if end < len(b) && b[end] == '.' {
					end++
				}
				out.Write(letters)
				if end < len(b) {
					out.WriteByte(' ')
				}
				i = end
				continue
			}
		}
		out.WriteByte(b[i])
		i++
	}
	return out.String()
}
