package auth

import (
	"context"
	"errors"
	"strings"
)

// ErrNoRecipient is returned when a message has no address. A person may have only a phone
// number. The caller logs "skipped: person has no email" and goes on; it never fails the action.
var ErrNoRecipient = errors.New("email: no recipient address")

// checkRecipient returns ErrNoRecipient for an empty or blank address.
func checkRecipient(to string) error {
	if strings.TrimSpace(to) == "" {
		return ErrNoRecipient
	}
	return nil
}

type Email struct {
	To       string
	Subject  string
	HTMLBody string
	TextBody string
	// Track enables provider open + link-click tracking for this message. Off by default —
	// only applicant-facing notices we audit (renewals, offers, messages) set it. NEVER set it
	// on single-use-token mail (password reset / claim): click-tracking rewrites links through
	// the provider, and inbox security scanners pre-click those, which would consume the token.
	Track bool
	// Headers are extra mail headers, for example List-Unsubscribe on the tracker emails.
	Headers map[string]string
	// Inline are images the HTML shows in place (a vessel photo in a message). The HTML refers
	// to each one as src="cid:<ContentID>". Postmark sends them as attachments with a ContentID.
	Inline []InlineImage
}

// InlineImage is one image embedded in the message (a CID attachment).
type InlineImage struct {
	ContentID   string // without the "cid:" prefix, e.g. "p1"
	Name        string // a file name, e.g. "photo-1.jpg"
	ContentType string // e.g. "image/jpeg"
	Data        []byte
}

// Mailer sends transactional email. Implementations: PostmarkMailer (prod),
// LogMailer (dev). Behind an interface so the provider is a wiring change. Send returns the
// provider's message id (Postmark MessageID — the key the open/click webhook correlates events
// back to; "" when the provider returns none, e.g. the dev LogMailer).
type Mailer interface {
	Send(ctx context.Context, msg Email) (string, error)
}
