package applications

import (
	"context"
	"fmt"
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

// typeNameOr returns the permit type's name, defaulting to "permit" when unknown so the
// emails never read awkwardly (e.g. "Your permit application…").
func typeNameOr(name string) string {
	if strings.TrimSpace(name) == "" {
		return "permit"
	}
	return name
}

// sendSubmitted emails the applicant a confirmation. For a newly-created unclaimed
// account it offers a button to set a password (via the existing /reset flow) so they
// can track the application.
func (s *Service) sendSubmitted(ctx context.Context, tenantID uuid.UUID, host, to string, newAccount bool, typeName string, meta emailMeta) {
	if to == "" {
		return
	}
	name := typeNameOr(typeName)
	body := []string{"Your " + name + " application has been submitted. We'll email you as it's reviewed."}
	var btn *email.Button
	if newAccount {
		body = append(body, "Set a password to track your application's progress.")
		btn = &email.Button{Text: "Set your password", URL: s.resetLink(host)}
	}
	meta.Kind = "application_received"
	s.sendRendered(ctx, tenantID, to, name+" application received", email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: "We received your " + name + " application.",
		Heading:   "Application received",
		Body:      body,
		Button:    btn,
	}, meta)
}

// sendWaitlisted confirms to the applicant that their application is on the permit
// type's waitlist (the type's capacity-driven waitlist policy routed it there on submit). The full
// position number arrives with the offer cycle (B2); here it's a simple confirmation.
// A newly-created unclaimed account is offered the set-a-password link as on submit.
func (s *Service) sendWaitlisted(ctx context.Context, tenantID uuid.UUID, host, to string, newAccount bool, typeName string, meta emailMeta) {
	if to == "" {
		return
	}
	name := typeNameOr(typeName)
	body := []string{"You're on the waitlist for " + name + ". We'll email you when a spot is offered."}
	var btn *email.Button
	if newAccount {
		body = append(body, "Set a password to track your place on the waitlist.")
		btn = &email.Button{Text: "Set your password", URL: s.resetLink(host)}
	}
	meta.Kind = "waitlisted"
	s.sendRendered(ctx, tenantID, to, "You're on the "+name+" waitlist", email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: "You've been added to the " + name + " waitlist.",
		Heading:   "You're on the waitlist",
		Body:      body,
		Button:    btn,
	}, meta)
}

// permitLink builds the boater-facing permit detail URL for a tenant host, mirroring
// resetLink: the granted status email links straight to the holder's permit page.
func (s *Service) permitLink(host string, permitID uuid.UUID) string {
	return strings.TrimSuffix(s.resetLink(host), "/reset") + "/permits/" + permitID.String()
}

// applicationsLink builds the boater-facing applications URL for a tenant host (the lifecycle
// list), mirroring permitLink.
func (s *Service) applicationsLink(host string) string {
	return strings.TrimSuffix(s.resetLink(host), "/reset") + "/applications"
}

// applicationLink builds the URL of one application's record page (the permit show page resolves
// an application UUID), where the message thread is read + replied to. Used by the message /
// request-info CTAs so an email links to the EXACT application, not the list. Falls back to the
// list when the application id is unknown.
func (s *Service) applicationLink(host string, applicationID *uuid.UUID) string {
	if applicationID == nil || *applicationID == uuid.Nil {
		return s.applicationsLink(host)
	}
	return strings.TrimSuffix(s.resetLink(host), "/reset") + "/permits/" + applicationID.String()
}

// paymentInstructions names every route this municipality accepts, card first when it can
// take one. Pure, so the wording is checkable without a Stripe account or a database.
func paymentInstructions(acceptsCards bool) []string {
	const office = "You can also pay by check or cash at the harbormaster's office; they'll mark it paid."
	if acceptsCards {
		return []string{
			"To pay by card, open the invoice using the button below and choose Pay online.",
			office,
		}
	}
	return []string{"You can pay by check or cash directly to the harbormaster's office; they'll mark it paid."}
}

// invoiceLink points at the boater invoice page for one invoice, mirroring permitLink.
func (s *Service) invoiceLink(host string, invoiceID uuid.UUID) string {
	return strings.TrimSuffix(s.resetLink(host), "/reset") + "/invoices/" + invoiceID.String()
}

// adminRecordLink points at the admin view of one permit record (the record page resolves the
// application id). Mail to a harbormaster links to admin URLs (convention #20).
func (s *Service) adminRecordLink(host string, applicationID uuid.UUID) string {
	return strings.TrimSuffix(s.resetLink(host), "/reset") + "/admin/permits/" + applicationID.String()
}

// adminInvoiceLink points at the admin view of one invoice. Mail to a harbormaster links to
// admin URLs, so the reader lands in the admin area, never in their personal pages.
func (s *Service) adminInvoiceLink(host string, invoiceID uuid.UUID) string {
	return strings.TrimSuffix(s.resetLink(host), "/reset") + "/admin/invoices/" + invoiceID.String()
}

// tenantHost is the host for a link when no request host is known: the tenant's primary
// domain. Emails that can originate from a webhook use it (a refund issued from the Stripe
// dashboard), because a webhook carries no tenant host. Empty when the tenant has no domain
// on file. The caller then omits the button rather than link to nowhere.
func (s *Service) tenantHost(ctx context.Context, tenantID uuid.UUID) string {
	h, err := s.store.Queries().GetTenantPrimaryHost(ctx, tenantID)
	if err != nil {
		return ""
	}
	return h
}

// SendInvoiceEmail loads an invoice + its lines and emails the holder the invoice
// document (kind "invoice", tracked — it's billing evidence). Called post-commit by
// every auto-generating lifecycle flow AND by the admin resend endpoint. The copy names
// every payment route the municipality accepts — card when its Stripe account can take one,
// and always cheque/cash — and the CTA opens the invoice page. NOTE: email_messages has no invoice FK — the audit row links via the first
// line's application/permit id when present (documented limitation).
// Unknown id → billing.ErrInvoiceNotFound (the resend endpoint's 404).
func (s *Service) SendInvoiceEmail(ctx context.Context, tenantID, invoiceID uuid.UUID, host string) error {
	inv, err := s.billing.GetInvoiceDetail(ctx, tenantID, invoiceID)
	if err != nil {
		return err
	}
	brand := s.brandForTenant(ctx, tenantID)
	body := []string{fmt.Sprintf("Invoice %s from %s.", inv.Reference, brand.Name)}
	for _, c := range inv.Charges {
		if c.Status == "void" {
			continue
		}
		body = append(body, fmt.Sprintf("%s — $%.2f", c.Description, float64(c.AmountCents)/100))
	}
	if inv.BalanceCents > 0 {
		body = append(body, fmt.Sprintf("Total due: $%.2f.", float64(inv.BalanceCents)/100))
		// Name every route the municipality actually accepts. The copy was written when
		// there was no online payment and still said cheque-or-cash only, months after card
		// payment went live — so boaters were told to post a cheque for an invoice they
		// could have paid in a minute from the button below.
		body = append(body, paymentInstructions(s.acceptsCards(ctx, tenantID))...)
	} else {
		body = append(body, "This invoice is settled — no payment is due.")
	}
	m := email.Message{
		Brand:     brand,
		Preheader: "Invoice " + inv.Reference,
		Heading:   "Invoice " + inv.Reference,
		Body:      body,
		Button:    &email.Button{Text: "View invoice", URL: s.invoiceLink(host, inv.ID)},
	}
	meta := emailMeta{Kind: "invoice", RecipientUserID: &inv.HolderUserID}
	for _, c := range inv.Charges {
		if c.ApplicationID != nil && meta.ApplicationID == nil {
			meta.ApplicationID = c.ApplicationID
		}
		if c.PermitID != nil && meta.PermitID == nil {
			meta.PermitID = c.PermitID
		}
	}
	s.sendRendered(ctx, tenantID, inv.HolderEmail, "Invoice "+inv.Reference+" — "+brand.Name, m, meta)
	return nil
}

// sendStatus emails the applicant a status update. host + permitID are threaded only for
// the granted arm, which adds a "View your permit" CTA linking to the holder's permit page
// (permitID == uuid.Nil → the button is omitted, e.g. for non-grant statuses).
func (s *Service) sendStatus(ctx context.Context, tenantID uuid.UUID, to, status, typeName, host string, permitID uuid.UUID, meta emailMeta) {
	if to == "" {
		return
	}
	meta.Kind = "status_" + status
	if permitID != uuid.Nil {
		meta.PermitID = &permitID
	}
	name := typeNameOr(typeName)
	// Subject + heading default to the generic "application update" used by the existing
	// status arms; the waitlist/offer arms override them so the mail reads correctly.
	subject := name + " application update"
	heading := "Application update"
	var btn *email.Button
	var line string
	switch status {
	case StatusApproved:
		line = "Your " + name + " application has been approved."
	case StatusRejected:
		line = "Your " + name + " application was not approved."
	case StatusGranted:
		line = "Your " + name + " application has been granted."
		if permitID != uuid.Nil && host != "" {
			btn = &email.Button{Text: "View your permit", URL: s.permitLink(host, permitID)}
		}
	case StatusProposed:
		line = "The harbor master has proposed a location for your " + name + ". Sign in to review and accept or decline it."
	case StatusOffered:
		subject = "A " + name + " is available for you"
		heading = "It's your turn on the waitlist"
		line = "A spot has opened up and it's your turn on the " + name + " waitlist. Sign in to your applications to accept or decline it now."
	case StatusWaitlisted:
		subject = "You're on the " + name + " waitlist"
		heading = "You're on the waitlist"
		line = "You've been added to the " + name + " waitlist. We'll email you when a spot is offered."
	default:
		return
	}
	s.sendRendered(ctx, tenantID, to, subject, email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: line,
		Heading:   heading,
		Body:      []string{line},
		Button:    btn,
	}, meta)
}

// emailActiveAdmins renders + sends one HM-facing notice (open/click tracking OFF — these are
// internal, not applicant-facing) to every ACTIVE admin of the tenant; no-op when there are none.
// The shared "list active admins → render → send" path behind every notifyAdmins* helper.
func (s *Service) emailActiveAdmins(ctx context.Context, tenantID uuid.UUID, subject string, m email.Message) {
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
	htmlBody, textBody := email.Render(m)
	for _, to := range emails {
		_, _ = s.mailer.Send(ctx, auth.Email{To: to, Subject: subject, HTMLBody: htmlBody, TextBody: textBody})
	}
}

// notifyAdmins emails the municipality's admins that a new application needs review
// (best-effort, after commit). The button links to the tenant's review queue.
func (s *Service) notifyAdmins(ctx context.Context, tenantID uuid.UUID, host, applicantName, vesselName, typeName string) {
	name := typeNameOr(typeName)
	who := applicantName
	if who == "" {
		who = "An applicant"
	}
	line := who + " submitted a " + name + " application"
	if vesselName != "" {
		line += " for " + vesselName
	}
	subject := "New " + name + " application"
	queueURL := strings.TrimSuffix(s.resetLink(host), "/reset") + "/admin/permits?tab=queue"
	s.emailActiveAdmins(ctx, tenantID, subject, email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: "A new " + name + " application needs review.",
		Heading:   subject,
		Body:      []string{line + ". Review it in the harbor console."},
		Button:    &email.Button{Text: "Review applications", URL: queueURL},
	})
}

// notifyAdminsPermitNeedsNumber emails the municipality's active admins that a permit was
// issued via a boater-driven path (a waitlist offer accept, or a numberless counter-proposal)
// and now needs a permit number — an empty permit_number is the "pending" signal. Best-effort,
// after commit. Mirrors notifyAdminsReplied (no button — the host isn't threaded here).
func (s *Service) notifyAdminsPermitNeedsNumber(ctx context.Context, tenantID uuid.UUID, holderName, typeName string) {
	name := typeNameOr(typeName)
	who := holderName
	if who == "" {
		who = "an applicant"
	}
	subject := "A " + name + " permit needs a permit number"
	line := "A " + name + " permit was issued to " + who + " via the waitlist and needs a permit number — assign it in Permits to finalize it."
	s.emailActiveAdmins(ctx, tenantID, subject, email.Message{
		Brand:     s.brandForTenant(ctx, tenantID),
		Preheader: "A permit needs a permit number.",
		Heading:   subject,
		Body:      []string{line},
	})
}

// sendRendered renders + sends an applicant-facing email with open/click tracking enabled, then
// records an email_messages row (best-effort) so the harbormaster can audit its delivery history.
// tenantID scopes the recording; meta supplies the application/permit/message linkage + kind.
func (s *Service) sendRendered(ctx context.Context, tenantID uuid.UUID, to, subject string, m email.Message, meta emailMeta) {
	htmlBody, textBody := email.Render(m)
	id, _ := s.mailer.Send(ctx, auth.Email{To: to, Subject: subject, HTMLBody: htmlBody, TextBody: textBody, Track: true}) // best-effort
	s.recordSentEmail(ctx, tenantID, id, to, subject, meta)
}
