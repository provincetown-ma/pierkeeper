package auth

import "context"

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
}

// Mailer sends transactional email. Implementations: PostmarkMailer (prod),
// LogMailer (dev). Behind an interface so the provider is a wiring change. Send returns the
// provider's message id (Postmark MessageID — the key the open/click webhook correlates events
// back to; "" when the provider returns none, e.g. the dev LogMailer).
type Mailer interface {
	Send(ctx context.Context, msg Email) (string, error)
}
