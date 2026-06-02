package applications

import (
	"context"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

func mail(to, subject, text string) auth.Email {
	return auth.Email{To: to, Subject: subject, TextBody: text, HTMLBody: "<p>" + text + "</p>"}
}

// sendSubmitted emails the applicant a confirmation. For a newly-created unclaimed
// account it points them at /reset to set a password and track the application. No
// token is minted here — /reset triggers the existing set-password flow.
func (s *Service) sendSubmitted(ctx context.Context, host, to string, newAccount bool) {
	text := "Your mooring application has been submitted. We'll email you as it's reviewed."
	if newAccount {
		text += "\n\nTo track it, set a password for your account: " + s.resetLink(host)
	}
	s.send(ctx, to, "Mooring application received", text)
}

func (s *Service) sendStatus(ctx context.Context, to, status string) {
	var line string
	switch status {
	case StatusApproved:
		line = "Your mooring application has been approved."
	case StatusRejected:
		line = "Your mooring application was not approved."
	case StatusAssigned:
		line = "A mooring has been assigned to you."
	default:
		return
	}
	s.send(ctx, to, "Mooring application update", line)
}

func (s *Service) send(ctx context.Context, to, subject, text string) {
	if to == "" {
		return
	}
	_ = s.mailer.Send(ctx, mail(to, subject, text)) // best-effort
}
