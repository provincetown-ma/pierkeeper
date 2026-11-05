package applications

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/billing"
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
	const office = "You can also pay by check or cash at the harbormaster's office."
	if acceptsCards {
		return []string{
			"To pay by card, open the invoice using the button below and choose Pay online.",
			office,
		}
	}
	return []string{"You can pay by check or cash directly to the harbormaster's office."}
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
//
// TODO(task 18): the link base comes from the tenant id. The hostnames table is gone, so
// this gives "" for now.
func (s *Service) tenantHost(ctx context.Context, tenantID uuid.UUID) string {
	_, _ = ctx, tenantID
	return ""
}

// SendInvoiceEmail emails the holder their invoice with no note. Every lifecycle flow that
// raises an invoice calls it post-commit (best-effort). Unknown id → billing.ErrInvoiceNotFound.
func (s *Service) SendInvoiceEmail(ctx context.Context, tenantID, invoiceID uuid.UUID, host string) error {
	return s.SendInvoice(ctx, tenantID, invoiceID, host, "")
}

// ErrInvoiceVoid: a void invoice is not sent; nothing is due on it.
var ErrInvoiceVoid = errors.New("this invoice is void, so there is nothing to send")

// SendInvoice emails the holder the invoice document, with an optional note from the
// harbormaster above it. The copy names every payment route the municipality accepts (card
// when its Stripe account can take one, and always check or cash). The email is recorded
// against the invoice (email_messages.invoice_id), so the harbormaster sees when it was sent
// and whether it was delivered and opened.
//
// A holder who has not set a password cannot pass the sign-in page that "View invoice" opens,
// so for them the button is "Set your password and pay": a single-use claim link that signs
// them in and opens the invoice. That email is NOT tracked, because click-tracking would let
// an inbox scanner spend the token; it is still recorded.
func (s *Service) SendInvoice(ctx context.Context, tenantID, invoiceID uuid.UUID, host, note string) error {
	inv, err := s.billing.GetInvoiceDetail(ctx, tenantID, invoiceID)
	if err != nil {
		return err
	}
	if inv.Status == "void" {
		return ErrInvoiceVoid
	}
	brand := s.brandForTenant(ctx, tenantID)
	lines := make([]invoiceEmailLine, 0, len(inv.Charges))
	for _, c := range inv.Charges {
		if c.Status != "void" {
			lines = append(lines, invoiceEmailLine{c.Description, c.AmountCents})
		}
	}
	unclaimed, _ := s.memberUnclaimed(ctx, tenantID, inv.HolderUserID)
	// An invoice for a permit (or an application) opens the permit page: the person sees the
	// permit and pays its fee in one place (its Cost section). A manual invoice with no permit
	// opens the invoice page.
	path := invoicePayPath(inv.ID, inv.Charges)
	onPermit := !strings.HasPrefix(path, "/invoices/")
	body := invoiceEmailBody(inv.Reference, brand.Name, lines, inv.BalanceCents, s.acceptsCards(ctx, tenantID), note, unclaimed, onPermit)

	label := "View invoice"
	if onPermit {
		label = "View your permit"
		if inv.BalanceCents > 0 {
			label = "View your permit and pay"
		}
	}
	btn := &email.Button{Text: label, URL: strings.TrimSuffix(s.resetLink(host), "/reset") + path}
	track := true
	if unclaimed && s.claimLink != nil {
		if link, e := s.claimLink(ctx, host, inv.HolderEmail, path); e == nil && link != "" {
			label := "Set your password to view it"
			if inv.BalanceCents > 0 {
				label = "Set your password and pay"
			}
			btn = &email.Button{Text: label, URL: link}
			track = false
		}
	}
	m := email.Message{Brand: brand, Preheader: "Invoice " + inv.Reference, Heading: "Invoice " + inv.Reference, Body: body, Button: btn}
	meta := emailMeta{Kind: "invoice", RecipientUserID: &inv.HolderUserID, InvoiceID: &inv.ID}
	for _, c := range inv.Charges {
		if c.ApplicationID != nil && meta.ApplicationID == nil {
			meta.ApplicationID = c.ApplicationID
		}
		if c.PermitID != nil && meta.PermitID == nil {
			meta.PermitID = c.PermitID
		}
	}
	s.sendMessage(ctx, tenantID, inv.HolderEmail, "Invoice "+inv.Reference+" — "+brand.Name, m, meta, track)
	return nil
}

// invoicePayPath is where an invoice email's button goes: the permit page of the first line's
// permit, else of its application (the page resolves an application id too), else the invoice.
func invoicePayPath(invoiceID uuid.UUID, charges []billing.Charge) string {
	for _, c := range charges {
		if c.PermitID != nil {
			return "/permits/" + c.PermitID.String()
		}
	}
	for _, c := range charges {
		if c.ApplicationID != nil {
			return "/permits/" + c.ApplicationID.String()
		}
	}
	return "/invoices/" + invoiceID.String()
}

type invoiceEmailLine struct {
	Description string
	AmountCents int
}

// invoiceEmailBody is the invoice email's text. Pure, so what it says is checkable: the note
// first (the harbormaster's own words), then the lines, the total due and how to pay — or,
// when nothing is due, that the invoice is settled.
func invoiceEmailBody(reference, town string, lines []invoiceEmailLine, balanceCents int, acceptsCards bool, note string, unclaimed, onPermit bool) []string {
	body := []string{fmt.Sprintf("Invoice %s from %s.", reference, town)}
	if n := strings.TrimSpace(note); n != "" {
		body = append(body, "A note from the harbormaster: "+n)
	}
	for _, l := range lines {
		body = append(body, fmt.Sprintf("%s — %s", l.Description, money(l.AmountCents)))
	}
	if balanceCents > 0 {
		body = append(body, fmt.Sprintf("Total due: %s.", money(balanceCents)))
		// Name every route the municipality actually accepts. The copy was written when
		// there was no online payment and still said cheque-or-cash only, months after card
		// payment went live — so boaters were told to post a cheque for an invoice they
		// could have paid in a minute from the button below.
		const office = "You can also pay by check or cash at the harbormaster's office."
		switch {
		case unclaimed && acceptsCards && onPermit:
			body = append(body, "To pay online, set your password with the button below. It opens your permit, where you can pay its fee. The link works once.", office)
		case unclaimed && acceptsCards:
			body = append(body, "To pay online, set your password with the button below. It opens this invoice, and the link works once.", office)
		case acceptsCards && onPermit:
			body = append(body, "Your permit and its fee are on the same page: open it with the button below to pay online.", office)
		default:
			body = append(body, paymentInstructions(acceptsCards)...)
		}
	} else {
		body = append(body, "This invoice is settled — no payment is due.")
	}
	return body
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
	s.sendMessage(ctx, tenantID, to, subject, m, meta, true)
}

// sendMessage sends one applicant email and records it. track=false for an email that carries
// a single-use link (a claim link): the provider must not rewrite its links.
func (s *Service) sendMessage(ctx context.Context, tenantID uuid.UUID, to, subject string, m email.Message, meta emailMeta, track bool) {
	s.sendMessageInline(ctx, tenantID, to, subject, m, meta, track, nil)
}

// sendMessageInline is sendMessage with inline images: the bytes go as CID attachments
// (auth.Email.Inline) and m.Images refers to them by ContentID.
func (s *Service) sendMessageInline(ctx context.Context, tenantID uuid.UUID, to, subject string, m email.Message, meta emailMeta, track bool, inline []auth.InlineImage) (string, error) {
	htmlBody, textBody := email.Render(m)
	id, err := s.mailer.Send(ctx, auth.Email{To: to, Subject: subject, HTMLBody: htmlBody, TextBody: textBody, Track: track, Inline: inline})
	s.recordSentEmail(ctx, tenantID, id, to, subject, meta)
	return id, err
}
