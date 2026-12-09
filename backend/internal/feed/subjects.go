package feed

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// Helpers that the write sites share: names, money, and what a row says about an
// application, a permit or an invoice. They read in the caller's tenant transaction.

// Name returns the member's name now (the display name, else the email), else fallback. An id
// that is not a member of this municipality (or nil) gives fallback.
func Name(ctx context.Context, q *gen.Queries, id *uuid.UUID, fallback string) (string, error) {
	if id == nil || *id == uuid.Nil {
		return fallback, nil
	}
	n, err := fillName(ctx, q, id, "")
	if err != nil {
		return "", err
	}
	if n == "" {
		return fallback, nil
	}
	return n, nil
}

// Member returns id as a pointer, or nil for uuid.Nil (a platform super-admin with no
// membership here, or no actor).
func Member(id uuid.UUID) *uuid.UUID {
	if id == uuid.Nil {
		return nil
	}
	return &id
}

// MemberHere returns id when it is a member of this municipality (the users read is RLS
// scoped), else nil. The feed's foreign keys accept only a member of the same municipality.
func MemberHere(ctx context.Context, q *gen.Queries, id *uuid.UUID) (*uuid.UUID, error) {
	if id == nil || *id == uuid.Nil {
		return nil, nil
	}
	_, err := q.FeedMemberName(ctx, *id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("feed: member: %w", err)
	}
	return id, nil
}

// MemberAndName is MemberHere and Name in ONE read: the id when it is a member here (else
// nil), and the member's name (else fallback).
func MemberAndName(ctx context.Context, q *gen.Queries, id *uuid.UUID, fallback string) (*uuid.UUID, string, error) {
	if id == nil || *id == uuid.Nil {
		return nil, fallback, nil
	}
	n, err := q.FeedMemberName(ctx, *id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fallback, nil
	}
	if err != nil {
		return nil, "", fmt.Errorf("feed: member: %w", err)
	}
	return id, Or(n, fallback), nil
}

// Money renders cents as "$1,234.50".
func Money(cents int) string {
	neg := cents < 0
	if neg {
		cents = -cents
	}
	whole := fmt.Sprintf("%d", cents/100)
	var b strings.Builder
	for i, r := range whole {
		if i > 0 && (len(whole)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(r)
	}
	s := fmt.Sprintf("$%s.%02d", b.String(), cents%100)
	if neg {
		return "-" + s
	}
	return s
}

// Excerpt is the first n characters of a text on one line, with "…" when it was cut.
func Excerpt(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return strings.TrimSpace(string(r[:n])) + "…"
}

// Or returns s, else fallback.
func Or(s, fallback string) string {
	if strings.TrimSpace(s) == "" {
		return fallback
	}
	return s
}

// PublicStaffName is a staff member's name as a resident may read it: the display name only.
// An empty name, or one that holds an email address, becomes "The harbormaster", so a
// resident never sees a staff member's email address. Pure.
func PublicStaffName(name string) string {
	name = strings.TrimSpace(name)
	if name == "" || strings.Contains(name, "@") {
		return "The harbormaster"
	}
	return name
}

// Application is what a feed row says about an application.
type Application struct {
	ID           uuid.UUID
	UserID       uuid.UUID
	SubjectName  string // the applicant's name now ('' when unknown)
	TypeName     string
	VesselID     *uuid.UUID
	VesselName   string
	MooringID    *uuid.UUID
	PermitID     *uuid.UUID // the newest permit granted from it
	PermitNumber string
}

// LoadApplication reads an application for a feed row.
func LoadApplication(ctx context.Context, q *gen.Queries, appID uuid.UUID) (Application, error) {
	r, err := q.FeedApplication(ctx, appID)
	if err != nil {
		return Application{}, fmt.Errorf("feed: application: %w", err)
	}
	a := Application{ID: r.ID, UserID: r.UserID, SubjectName: r.SubjectName, TypeName: r.TypeName,
		VesselID: uuidPtr(r.VesselID), VesselName: r.VesselName, MooringID: uuidPtr(r.MooringID),
		PermitNumber: r.PermitNumber}
	if r.PermitID != "" {
		if id, e := uuid.Parse(r.PermitID); e == nil {
			a.PermitID = &id
		}
	}
	return a, nil
}

// Link is the admin record of the application.
func (a Application) Link() string { return "/admin/permits/" + a.ID.String() }

// Permit is what a feed row says about a permit.
type Permit struct {
	ID            uuid.UUID
	HolderID      uuid.UUID
	HolderName    string
	TypeName      string
	Number        string
	ApplicationID *uuid.UUID
	MooringID     *uuid.UUID
	VesselID      *uuid.UUID
	VesselName    string
}

// LoadPermit reads a permit for a feed row.
func LoadPermit(ctx context.Context, q *gen.Queries, permitID uuid.UUID) (Permit, error) {
	r, err := q.FeedPermit(ctx, permitID)
	if err != nil {
		return Permit{}, fmt.Errorf("feed: permit: %w", err)
	}
	return Permit{ID: r.ID, HolderID: r.HolderUserID, HolderName: r.HolderName, TypeName: r.TypeName,
		Number: r.PermitNumber, ApplicationID: uuidPtr(r.ApplicationID), MooringID: uuidPtr(r.MooringID),
		VesselID: uuidPtr(r.VesselID), VesselName: r.VesselName}, nil
}

// Link is the admin record of the permit: its application when it has one, else the permit.
func (p Permit) Link() string {
	if p.ApplicationID != nil {
		return "/admin/permits/" + p.ApplicationID.String()
	}
	return "/admin/permits/" + p.ID.String()
}

// Label is "the Kayak rack permit (K-010)" without the article: "Kayak rack permit (K-010)".
func (p Permit) Label() string {
	if p.Number != "" {
		return p.TypeName + " permit (" + p.Number + ")"
	}
	return p.TypeName + " permit"
}

// Mooring is what a feed row says about a mooring.
type Mooring struct {
	ID          uuid.UUID
	Label       string
	OwnerUserID *uuid.UUID
	OwnerName   string
}

// LoadMooring reads a mooring for a feed row.
func LoadMooring(ctx context.Context, q *gen.Queries, mooringID uuid.UUID) (Mooring, error) {
	r, err := q.FeedMooring(ctx, mooringID)
	if err != nil {
		return Mooring{}, fmt.Errorf("feed: mooring: %w", err)
	}
	return Mooring{
		ID: r.ID, Label: r.Label, OwnerUserID: uuidPtr(r.OwnerUserID), OwnerName: r.OwnerName,
	}, nil
}

// Link is the admin harbor view for a mooring.
func (m Mooring) Link() string { return "/admin/harbor" }

// Invoice is what a feed row says about an invoice.
type Invoice struct {
	ID         uuid.UUID
	HolderID   uuid.UUID
	HolderName string
	Reference  string // "2026-0004"
	TotalCents int
}

// LoadInvoice reads an invoice for a feed row.
func LoadInvoice(ctx context.Context, q *gen.Queries, invoiceID uuid.UUID) (Invoice, error) {
	r, err := q.FeedInvoice(ctx, invoiceID)
	if err != nil {
		return Invoice{}, fmt.Errorf("feed: invoice: %w", err)
	}
	return Invoice{ID: r.ID, HolderID: r.HolderUserID, HolderName: r.HolderName,
		Reference:  fmt.Sprintf("%d-%04d", r.IssuedAt.Time.Year(), r.InvoiceNumber),
		TotalCents: int(r.TotalCents)}, nil
}

// Link is the admin invoice page.
func (i Invoice) Link() string { return "/admin/invoices/" + i.ID.String() }

func uuidPtr(u pgtype.UUID) *uuid.UUID {
	if !u.Valid {
		return nil
	}
	id := uuid.UUID(u.Bytes)
	return &id
}

// RecordPermit writes the feed row for a permit change, in the caller's tenant tx. summary
// makes the sentence from the actor's name, the holder's name and the permit. actorKind is a
// feed actor kind; actorID is the membership (ignored for the system).
func RecordPermit(ctx context.Context, q *gen.Queries, tid, permitID uuid.UUID, kind, actorKind string, actorID *uuid.UUID, summary func(actor, holder string, p Permit) string, detail map[string]any) error {
	return Guard(ctx, q, kind, func() error { return recordPermitRow(ctx, q, tid, permitID, kind, actorKind, actorID, summary, detail) })
}

// recordPermitRow is the body of RecordPermit; RecordPermit runs it inside a feed savepoint.
func recordPermitRow(ctx context.Context, q *gen.Queries, tid, permitID uuid.UUID, kind, actorKind string, actorID *uuid.UUID, summary func(actor, holder string, p Permit) string, detail map[string]any) error {
	p, err := LoadPermit(ctx, q, permitID)
	if err != nil {
		return err
	}
	actorName := SystemName
	switch actorKind {
	case ActorStaff:
		if actorName, err = Name(ctx, q, actorID, CtxName(ctx, "Staff")); err != nil {
			return err
		}
	case ActorResident:
		if actorName, err = Name(ctx, q, actorID, "A resident"); err != nil {
			return err
		}
	default:
		actorID = nil
	}
	if actorID, err = MemberHere(ctx, q, actorID); err != nil {
		return err
	}
	return Record(ctx, q, tid, Event{
		Kind: kind, ActorKind: actorKind, ActorUserID: actorID, ActorName: actorName,
		SubjectUserID: Member(p.HolderID), SubjectName: p.HolderName,
		VesselID: p.VesselID, VesselName: p.VesselName, MooringID: p.MooringID,
		ApplicationID: p.ApplicationID, PermitID: &p.ID,
		Summary: summary(actorName, Or(p.HolderName, "a resident"), p), Link: p.Link(), Detail: detail,
	})
}

// RecordConditionalCleared writes one permit.conditional_cleared row (the system, minor) per
// permit whose conditional mark was just cleared. Runs in the caller's tenant tx.
func RecordConditionalCleared(ctx context.Context, q *gen.Queries, tid uuid.UUID, permitIDs []uuid.UUID) error {
	for _, id := range permitIDs {
		if err := RecordPermit(ctx, q, tid, id, "permit.conditional_cleared", ActorSystem, nil,
			func(_, holder string, p Permit) string {
				return "The " + p.Label() + " of " + holder + " is no longer conditional: the profile is complete"
			}, nil); err != nil {
			return err
		}
	}
	return nil
}

// PersonName is the first non-empty of the display name, the email and the phone. A person
// can have no email, so a label never reads the email alone. Pure.
func PersonName(displayName, email, phone string) string {
	for _, s := range []string{displayName, email, phone} {
		if strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}
