package applications

import (
	"context"
	"strings"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/email"
)

// brandForTenant resolves the municipality's email brand (name + color); falls back to
// the default HarborMaster brand if the tenant can't be read.
func (s *Service) brandForTenant(ctx context.Context, tenantID uuid.UUID) email.Brand {
	if t, err := s.store.Queries().GetTenantByID(ctx, tenantID); err == nil {
		return email.Brand{Name: t.Name, Color: t.PrimaryColor}
	}
	return email.DefaultBrand
}

// sendSubmitted emails the applicant a confirmation. For a newly-created unclaimed
// account it offers a button to set a password (via the existing /reset flow) so they
// can track the application.
func (s *Service) sendSubmitted(ctx context.Context, tenantID uuid.UUID, host, to string, newAccount bool) {
	if to == "" {
		return
	}
	body := []string{"Your mooring application has been submitted. We'll email you as it's reviewed."}
	var btn *email.Button
	if newAccount {
		body = append(body, "Set a password to track your application's progress.")
		btn = &email.Button{Text: "Set your password", URL: s.resetLink(host)}
	}
	s.sendRendered(ctx, to, "Mooring application received", email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: "We received your mooring application.",
		Heading:   "Application received",
		Body:      body,
		Button:    btn,
	})
}

func (s *Service) sendStatus(ctx context.Context, tenantID uuid.UUID, to, status string) {
	if to == "" {
		return
	}
	var line string
	switch status {
	case StatusApproved:
		line = "Your mooring application has been approved."
	case StatusRejected:
		line = "Your mooring application was not approved."
	case StatusAssigned:
		line = "A mooring has been assigned to you."
	case StatusProposed:
		line = "The harbor master has proposed a location for your mooring. Sign in to review and accept or decline it."
	default:
		return
	}
	s.sendRendered(ctx, to, "Mooring application update", email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: line,
		Heading:   "Application update",
		Body:      []string{line},
	})
}

// notifyAdmins emails the municipality's admins that a new application needs review
// (best-effort, after commit). The button links to the tenant's review queue.
func (s *Service) notifyAdmins(ctx context.Context, tenantID uuid.UUID, host, applicantName, vesselName string) {
	var emails []string
	_ = s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		rows, e := q.ListTenantAdmins(ctx)
		for _, r := range rows {
			if r.Status == "active" {
				emails = append(emails, r.Email)
			}
		}
		return e
	})
	if len(emails) == 0 {
		return
	}
	who := applicantName
	if who == "" {
		who = "An applicant"
	}
	line := who + " submitted a mooring application"
	if vesselName != "" {
		line += " for " + vesselName
	}
	queueURL := strings.TrimSuffix(s.resetLink(host), "/reset") + "/admin/applications"
	htmlBody, textBody := email.Render(email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: "A new mooring application needs review.",
		Heading:   "New mooring application",
		Body:      []string{line + ". Review it in the harbor console."},
		Button:    &email.Button{Text: "Review applications", URL: queueURL},
	})
	for _, to := range emails {
		_ = s.mailer.Send(ctx, auth.Email{To: to, Subject: "New mooring application", HTMLBody: htmlBody, TextBody: textBody})
	}
}

func (s *Service) sendRendered(ctx context.Context, to, subject string, m email.Message) {
	htmlBody, textBody := email.Render(m)
	_ = s.mailer.Send(ctx, auth.Email{To: to, Subject: subject, HTMLBody: htmlBody, TextBody: textBody}) // best-effort
}
