package applications

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/billing"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// IssueInput is one in-person issue: the harbormaster signs a customer up for a permit at the
// counter and settles the fee, in one step.
type IssueInput struct {
	// The customer: an existing member (CustomerUserID), or a new one by email (+ name, phone).
	CustomerUserID *uuid.UUID
	Email          string
	Name           string
	Phone          string

	PermitTypeID uuid.UUID
	FieldValues  map[string]any // the applicant's answers, keyed by field id
	HMValues     map[string]any // the harbormaster-assigned fields, keyed by field id
	PermitSpotID *uuid.UUID     // a spots type
	MooringID    *uuid.UUID     // a mooring type: an existing available mooring
	VesselID     *uuid.UUID     // one of the customer's saved vessels, or:
	VesselName   string
	VesselType   string
	VesselLoaFt  *float64
	PermitNumber string

	// Payment: "paid" (recorded now with Method + Reference), "invoice" (emailed, pay later),
	// or "waive" (no charge: the fee's invoice is voided).
	Payment   string
	Method    string
	Reference string
}

// IssueResult says what was issued and how the fee was settled.
type IssueResult struct {
	ApplicationID  uuid.UUID
	PermitID       uuid.UUID
	PermitNumber   string
	CustomerUserID uuid.UUID
	NewCustomer    bool
	Conditional    bool       // the customer's required profile is incomplete; they finish it later
	InvoiceID      *uuid.UUID // the fee's invoice (nil for a free permit)
	FeeCents       int
	Payment        string // what happened to the fee: paid | invoice | waived | none
}

// ErrPaymentFailed: the permit was issued, but recording the payment or waiving the fee failed.
// The result is still returned; the harbormaster settles the fee from the invoice.
var ErrPaymentFailed = errors.New("the permit was issued, but the payment was not recorded")

// IssueForCustomer issues a permit for a customer in person: find or create the customer, file
// the application as the harbormaster (Submit with IssuedBy), grant it at once with the permit
// number (a conditional grant when the customer's profile is incomplete), then settle the fee:
// record the payment, leave the invoice to pay online, or waive it. It reuses the ONE apply and
// grant path, so an in-person permit is the same record as any other: application, events,
// permit, invoice, emails.
func (s *Service) IssueForCustomer(ctx context.Context, tenantID, adminID uuid.UUID, host string, in IssueInput) (IssueResult, error) {
	var res IssueResult
	if strings.TrimSpace(in.PermitNumber) == "" {
		return res, ErrPermitNumberRequired
	}
	switch in.Payment {
	case "paid":
		switch in.Method {
		case "cash", "check", "other":
		default:
			return res, ErrBadRequest
		}
	case "invoice", "waive":
	default:
		return res, ErrBadRequest
	}

	sub := SubmitInput{
		PermitTypeID: &in.PermitTypeID,
		FieldValues:  in.FieldValues,
		PermitSpotID: in.PermitSpotID,
		MooringID:    in.MooringID,
		VesselID:     in.VesselID,
		VesselName:   strings.TrimSpace(in.VesselName),
		VesselType:   strings.TrimSpace(in.VesselType),
		VesselLoaFt:  in.VesselLoaFt,
		Host:         host,
		IssuedBy:     &adminID,
		Profile:      map[string]any{},
	}
	if in.MooringID != nil {
		sub.Kind = KindClaimExisting
	}
	if n := strings.TrimSpace(in.Name); n != "" {
		sub.Profile["full_name"] = n
	}
	if ph := strings.TrimSpace(in.Phone); ph != "" {
		sub.Profile["phone"] = ph
	}
	if in.CustomerUserID != nil {
		sub.AuthedUserID = in.CustomerUserID
	} else {
		email := strings.ToLower(strings.TrimSpace(in.Email))
		if email == "" {
			return res, ErrBadRequest
		}
		sub.ApplicantEmail = email
		sub.ApplicantName = strings.TrimSpace(in.Name)
	}

	appID, created, err := s.Submit(ctx, tenantID, sub)
	if err != nil {
		return res, err
	}
	res.ApplicationID, res.NewCustomer = appID, created

	// Grant now. Conditional is always asked for: a complete profile ignores it, an incomplete
	// one gets a conditional permit instead of a refusal.
	opts := AssignOpts{
		PermitNumber:     strings.TrimSpace(in.PermitNumber),
		Conditional:      true,
		FieldValues:      in.HMValues,
		SkipInvoiceEmail: in.Payment != "invoice",
	}
	if err := s.Assign(ctx, tenantID, appID, adminID, host, "Issued in person", opts); err != nil {
		// The application stays filed; the harbormaster can finish it from the record page.
		return res, err
	}

	// What was issued, and the fee's invoice.
	err = s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		pm, e := q.GetPermitViewByApplicationID(ctx, pgUUID(&appID))
		if e != nil {
			return e
		}
		res.PermitID, res.PermitNumber, res.CustomerUserID, res.Conditional = pm.ID, pm.PermitNumber, pm.HolderUserID, pm.Conditional
		charges, e := q.ListChargesForPermitRecord(ctx, gen.ListChargesForPermitRecordParams{PermitID: pgUUID(&pm.ID), ApplicationID: pgUUID(&appID)})
		if e != nil {
			return e
		}
		for _, c := range charges {
			if c.Status == "owed" && c.InvoiceID.Valid {
				id := uuid.UUID(c.InvoiceID.Bytes)
				res.InvoiceID = &id
				res.FeeCents += int(c.AmountCents)
			}
		}
		return nil
	})
	if err != nil {
		return res, err
	}

	switch {
	case res.InvoiceID == nil:
		res.Payment = "none"
	case in.Payment == "paid":
		if e := s.billing.RecordInvoicePayment(ctx, tenantID, *res.InvoiceID, in.Method, strings.TrimSpace(in.Reference), adminID, 0); e != nil {
			return res, errors.Join(ErrPaymentFailed, e)
		}
		res.Payment = "paid"
	case in.Payment == "waive":
		if e := s.billing.VoidInvoice(ctx, tenantID, *res.InvoiceID); e != nil {
			return res, errors.Join(ErrPaymentFailed, e)
		}
		res.Payment = "waived"
	default:
		res.Payment = "invoice"
	}
	return res, nil
}

// IssueQuote is what the issue form shows before the harbormaster confirms: the fee for this
// type (and boat length, for a per-foot type), and a suggested next permit number.
type IssueQuote struct {
	FeeCents              int
	SuggestedPermitNumber string
}

// QuoteIssue prices a permit type with the ONE pricing rule the grant uses, and suggests the
// number after the type's newest numbered permit.
func (s *Service) QuoteIssue(ctx context.Context, tenantID, permitTypeID uuid.UUID, loaFt float64) (IssueQuote, error) {
	var out IssueQuote
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		info, e := q.GetPermitTypeGrantInfo(ctx, permitTypeID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrInvalidPermitType
		} else if e != nil {
			return e
		}
		out.FeeCents = billing.PermitFeeCents(info.PricingMode, int(info.PriceCents), loaFt, int(info.MinimumChargeCents))
		last, e := q.LastPermitNumberForType(ctx, permitTypeID)
		if e == nil {
			out.SuggestedPermitNumber = NextPermitNumber(last)
		} else if !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		return nil
	})
	return out, err
}

var trailingDigits = regexp.MustCompile(`^(.*?)(\d+)$`)

// NextPermitNumber suggests the number after `last`: its trailing digits plus one, keeping
// their width ("K-009" → "K-010", "2026-41" → "2026-42"). A number that does not end in digits
// gets no suggestion. It is only a suggestion; the unique index is the guard.
func NextPermitNumber(last string) string {
	m := trailingDigits.FindStringSubmatch(strings.TrimSpace(last))
	if m == nil {
		return ""
	}
	n, err := strconv.Atoi(m[2])
	if err != nil {
		return ""
	}
	next := strconv.Itoa(n + 1)
	if len(next) < len(m[2]) {
		next = strings.Repeat("0", len(m[2])-len(next)) + next
	}
	return m[1] + next
}
