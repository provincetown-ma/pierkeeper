package applications

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// ActivityEntry is one line of a permit record's history: a status change, an audit action
// (revoke/renew/number), a payment, a refund, or an email. The service composes it at read
// time from the tables that already record these. Nothing is written, and there is no new
// source of truth.
type ActivityEntry struct {
	Kind      string    // status | audit | payment | refund | email
	At        time.Time // UTC
	ActorKind string    // applicant | harbormaster | system
	ActorName string    // display name or email; "" for the system
	Summary   string    // one plain sentence
	Detail    string    // a second line, or ""
}

// activityPayment and activityRefund are the composer's inputs. They are separate from the
// generated row types so the composition is a pure function a unit test can drive.
type activityPayment struct {
	ID             uuid.UUID
	AmountCents    int
	Method         string // card | cash | check | other
	Status         string // succeeded | refunded
	Reference      string
	At             time.Time // succeeded_at, falling back to created_at
	RecordedByName string    // the admin who recorded an offline payment ("" for card)
	RefundedAt     time.Time // zero unless Status == refunded
	RefundedByName string
}

type activityRefund struct {
	PaymentID       uuid.UUID
	AmountCents     int
	Status          string // pending | requires_action | succeeded | failed | canceled
	Source          string // admin | dashboard
	At              time.Time
	RequestedByName string
}

// ListPermitActivity reads everything that happened to a permit record and composes it,
// newest first. includeDelivery adds email delivery telemetry to the email entries. It is
// true only for an admin viewer: opens and clicks are the harbormaster's evidence, not the
// holder's. permitID and applicationID match the record's charges and emails exactly like
// ListChargesForPermitRecord (the application phase passes permitID=nil).
func (s *Service) ListPermitActivity(ctx context.Context, tenantID uuid.UUID, permitID, applicationID *uuid.UUID, includeDelivery bool) ([]ActivityEntry, error) {
	if permitID == nil && applicationID == nil {
		return []ActivityEntry{}, nil
	}
	var events []ApplicationEventDTO
	var payments []activityPayment
	var refunds []activityRefund
	var emails []EmailRecordDTO
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		if applicationID != nil {
			evs, e := q.ListApplicationEvents(ctx, *applicationID)
			if e != nil {
				return e
			}
			for _, ev := range evs {
				events = append(events, ApplicationEventDTO{
					FromStatus: ev.FromStatus, ToStatus: ev.ToStatus, ActorKind: ev.ActorKind,
					ActorName: actorName(ev.ActorName, ev.ActorEmail), Note: ev.Note, CreatedAt: ev.CreatedAt.Time,
				})
			}
		}
		prs, e := q.ListPaymentsForPermitRecord(ctx, gen.ListPaymentsForPermitRecordParams{PermitID: pgUUID(permitID), ApplicationID: pgUUID(applicationID)})
		if e != nil {
			return e
		}
		for _, r := range prs {
			p := activityPayment{
				ID: r.ID, AmountCents: int(r.AmountCents), Method: r.Method, Status: r.Status,
				Reference: r.Reference, At: r.CreatedAt.Time,
				RecordedByName: strOr(r.RecordedByName), RefundedByName: strOr(r.RefundedByName),
			}
			if r.SucceededAt.Valid {
				p.At = r.SucceededAt.Time
			}
			if r.RefundedAt.Valid {
				p.RefundedAt = r.RefundedAt.Time
			}
			payments = append(payments, p)
		}
		rrs, e := q.ListRefundsForPermitRecord(ctx, gen.ListRefundsForPermitRecordParams{PermitID: pgUUID(permitID), ApplicationID: pgUUID(applicationID)})
		if e != nil {
			return e
		}
		for _, r := range rrs {
			at := r.CreatedAt.Time
			if r.Status == "succeeded" && r.UpdatedAt.Valid {
				at = r.UpdatedAt.Time
			}
			refunds = append(refunds, activityRefund{
				PaymentID: r.PaymentID, AmountCents: int(r.AmountCents), Status: r.Status, Source: r.Source,
				At: at, RequestedByName: strOr(r.RequestedByName),
			})
		}
		ems, e := q.ListEmailMessagesForRecord(ctx, gen.ListEmailMessagesForRecordParams{PermitID: pgUUID(permitID), ApplicationID: pgUUID(applicationID)})
		if e != nil {
			return e
		}
		for _, m := range ems {
			emails = append(emails, EmailRecordDTO{
				Kind: m.Kind, Subject: m.Subject, RecipientEmail: m.RecipientEmail, CreatedAt: m.CreatedAt.Time,
				DeliveredAt: tsPtr(m.DeliveredAt), OpenCount: int(m.OpenCount), ClickCount: int(m.ClickCount), BouncedAt: tsPtr(m.BouncedAt),
			})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return composeActivity(events, payments, refunds, emails, includeDelivery), nil
}

// composeActivity turns the four sources into one list, newest first. It is pure.
//
// A refund has two records in the database and must show once. The payment row's
// status='refunded' is the authority for "the money went back", so the composer skips a
// succeeded payment_refunds row on a payment that is already refunded. An in-flight row
// reads "in progress". A succeeded row on a payment that is NOT yet refunded is a partial.
// Failed and canceled rows are omitted: they moved no money, and the harbormaster sees
// them in the console. An offline refund has no payment_refunds row at all and comes from
// the payment row alone.
func composeActivity(events []ApplicationEventDTO, payments []activityPayment, refunds []activityRefund, emails []EmailRecordDTO, includeDelivery bool) []ActivityEntry {
	out := make([]ActivityEntry, 0, len(events)+2*len(payments)+len(refunds)+len(emails))
	for _, ev := range events {
		kind := "status"
		switch ev.ToStatus {
		case eventPermitRevoked, eventPermitRenewed, eventPermitNumberAssigned:
			kind = "audit"
		}
		out = append(out, ActivityEntry{
			Kind: kind, At: ev.CreatedAt.UTC(), ActorKind: readerActorKind(ev.ActorKind), ActorName: eventActorName(ev),
			Summary: statusSentence(ev.ToStatus), Detail: eventDetail(ev),
		})
	}
	refundedPayments := map[uuid.UUID]bool{}
	for _, p := range payments {
		// The amount is the whole payment, which is the ledger fact. A payment settles one
		// invoice today; a future cart payment could span records.
		amount := money(p.AmountCents)
		if p.Method == "card" {
			out = append(out, ActivityEntry{Kind: "payment", At: p.At.UTC(), ActorKind: "applicant", Summary: "Paid " + amount + " by card"})
		} else {
			detail := ""
			if p.Reference != "" {
				detail = "Reference " + p.Reference
			}
			out = append(out, ActivityEntry{
				Kind: "payment", At: p.At.UTC(), ActorKind: "harbormaster", ActorName: p.RecordedByName,
				Summary: "Harbormaster recorded a " + amount + " " + p.Method + " payment", Detail: detail,
			})
		}
		if p.Status == "refunded" {
			refundedPayments[p.ID] = true
			actorKind, actorName := "system", ""
			if p.RefundedByName != "" {
				actorKind, actorName = "harbormaster", p.RefundedByName
			}
			at := p.RefundedAt
			if at.IsZero() {
				at = p.At
			}
			out = append(out, ActivityEntry{
				Kind: "refund", At: at.UTC(), ActorKind: actorKind, ActorName: actorName,
				Summary: "Refunded " + amount, Detail: refundReturnDetail(p.Method),
			})
		}
	}
	for _, r := range refunds {
		amount := money(r.AmountCents)
		var summary string
		switch r.Status {
		case "pending", "requires_action":
			summary = "Refund of " + amount + " in progress"
		case "succeeded":
			if refundedPayments[r.PaymentID] {
				continue // the payment row already says so
			}
			summary = "Partial refund of " + amount
		default:
			continue // failed / canceled: nothing moved
		}
		actorKind, actorName, detail := "harbormaster", r.RequestedByName, ""
		if r.Source == "dashboard" {
			actorKind, actorName, detail = "system", "", "Issued from the Stripe dashboard"
		}
		out = append(out, ActivityEntry{Kind: "refund", At: r.At.UTC(), ActorKind: actorKind, ActorName: actorName, Summary: summary, Detail: detail})
	}
	for _, m := range emails {
		out = append(out, ActivityEntry{
			Kind: "email", At: m.CreatedAt.UTC(), ActorKind: "system",
			Summary: m.Subject, Detail: emailDetail(m, includeDelivery),
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out
}

// statusSentences are the reader's words for each status and audit action.
var statusSentences = map[string]string{
	StatusSubmitted:           "Application submitted",
	StatusUnderReview:         "Application under review",
	StatusAwaitingApplicant:   "The harbormaster requested more information",
	StatusProposed:            "The harbormaster proposed a location",
	StatusApproved:            "Application approved",
	StatusGranted:             "Permit granted",
	StatusRejected:            "Application not approved",
	StatusWithdrawn:           "Application withdrawn",
	StatusWaitlisted:          "Added to the waitlist",
	StatusOffered:             "A spot was offered",
	eventPermitRevoked:        "Permit revoked",
	eventPermitRenewed:        "Permit renewed",
	eventPermitNumberAssigned: "Permit number assigned",
}

// statusSentence returns the sentence for a status or audit action. It turns an unknown
// token into words ("some_new_state" → "Some new state"), so a resident never reads a
// database value.
func statusSentence(toStatus string) string {
	if s, ok := statusSentences[toStatus]; ok {
		return s
	}
	words := strings.ReplaceAll(strings.TrimSpace(toStatus), "_", " ")
	if words == "" {
		return ""
	}
	return strings.ToUpper(words[:1]) + words[1:]
}

// readerActorKind maps the events table's actor_kind to the record's vocabulary.
func readerActorKind(actorKind string) string {
	switch actorKind {
	case "admin":
		return "harbormaster"
	case "applicant":
		return "applicant"
	default:
		return "system"
	}
}

// eventActorName blanks the placeholder "system" name, so the entry does not read
// "system · system".
func eventActorName(ev ApplicationEventDTO) string {
	if ev.ActorName == "system" {
		return ""
	}
	return ev.ActorName
}

// eventDetail keeps a note unless it only repeats the summary. The revoke path writes
// "permit revoked", which the summary already says.
func eventDetail(ev ApplicationEventDTO) string {
	note := strings.TrimSpace(ev.Note)
	if strings.EqualFold(note, statusSentence(ev.ToStatus)) {
		return ""
	}
	return note
}

// refundReturnDetail says where a refund goes for each payment method.
func refundReturnDetail(method string) string {
	if method == "card" {
		return "Returned to the original card"
	}
	return "Recorded by the harbormaster's office"
}

// emailDetail is "Sent to <address>", plus delivery telemetry for an admin viewer only.
func emailDetail(m EmailRecordDTO, includeDelivery bool) string {
	parts := []string{"Sent to " + m.RecipientEmail}
	if !includeDelivery {
		return parts[0]
	}
	if m.BouncedAt != nil {
		return parts[0] + " · Bounced"
	}
	if m.DeliveredAt != nil {
		parts = append(parts, "Delivered")
	}
	if m.OpenCount > 1 {
		parts = append(parts, fmt.Sprintf("Opened ×%d", m.OpenCount))
	} else if m.OpenCount == 1 {
		parts = append(parts, "Opened")
	}
	if m.ClickCount > 0 {
		parts = append(parts, "Link clicked")
	}
	return strings.Join(parts, " · ")
}

// strOr returns the string behind a nullable column, or "" when NULL.
func strOr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
