package auth

import "context"

type Email struct {
	To       string
	Subject  string
	HTMLBody string
	TextBody string
}

// Mailer sends transactional email. Implementations: PostmarkMailer (prod),
// LogMailer (dev). Behind an interface so the provider is a wiring change.
type Mailer interface {
	Send(ctx context.Context, msg Email) error
}
