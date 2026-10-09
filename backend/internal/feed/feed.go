package feed

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// Event is one interaction to record. Kind must be in the catalog (Kinds). A missing name is
// filled from the membership when its user id is known. OccurredAt nil = now.
type Event struct {
	Kind          string
	ActorKind     string // resident | staff | system
	ActorUserID   *uuid.UUID
	ActorName     string
	SubjectUserID *uuid.UUID
	SubjectName   string
	VesselID      *uuid.UUID
	VesselName    string
	ApplicationID *uuid.UUID
	PermitID      *uuid.UUID
	InvoiceID     *uuid.UUID
	Summary       string // the sentence, plain text
	Link          string // the ADMIN path to open
	Detail        map[string]any
	OccurredAt    *time.Time
}

// SystemName is the actor name of an automatic action.
const SystemName = "System"

// ErrUnknownKind is returned for a kind that is not in the catalog.
var ErrUnknownKind = errors.New("feed: unknown kind")

// Record writes one feed row in the CALLER's transaction (q must be a tenant transaction for
// tid). A failure fails the action, as the audit log does.
func Record(ctx context.Context, q *gen.Queries, tid uuid.UUID, e Event) error {
	k, ok := Kinds[e.Kind]
	if !ok {
		return fmt.Errorf("%w: %q", ErrUnknownKind, e.Kind)
	}
	switch e.ActorKind {
	case ActorResident, ActorStaff, ActorSystem:
	default:
		return fmt.Errorf("feed: bad actor kind %q for %s", e.ActorKind, e.Kind)
	}
	if e.Summary == "" {
		return fmt.Errorf("feed: %s has no summary", e.Kind)
	}
	if e.ActorKind == ActorSystem && e.ActorName == "" {
		e.ActorName = SystemName
	}
	var err error
	if e.ActorName, err = fillName(ctx, q, e.ActorUserID, e.ActorName); err != nil {
		return err
	}
	if e.SubjectName, err = fillName(ctx, q, e.SubjectUserID, e.SubjectName); err != nil {
		return err
	}
	detail := []byte("{}")
	if len(e.Detail) > 0 {
		if detail, err = json.Marshal(e.Detail); err != nil {
			return fmt.Errorf("feed: detail of %s: %w", e.Kind, err)
		}
	}
	var at pgtype.Timestamptz
	if e.OccurredAt != nil {
		at = pgtype.Timestamptz{Time: *e.OccurredAt, Valid: true}
	}
	_, err = q.InsertActivity(ctx, gen.InsertActivityParams{
		TenantID: tid, OccurredAt: at, Kind: e.Kind, Category: k.Category, Prominence: k.Prominence,
		ActorKind: e.ActorKind, ActorUserID: pgID(e.ActorUserID), ActorName: e.ActorName,
		SubjectUserID: pgID(e.SubjectUserID), SubjectName: e.SubjectName,
		VesselID: pgID(e.VesselID), VesselName: e.VesselName,
		ApplicationID: pgID(e.ApplicationID), PermitID: pgID(e.PermitID), InvoiceID: pgID(e.InvoiceID),
		Summary: e.Summary, Link: e.Link, Detail: detail,
	})
	if err != nil {
		return fmt.Errorf("feed: record %s: %w", e.Kind, err)
	}
	return nil
}

// fillName returns name, or the member's name now when name is empty and id is known.
// An id that is not a member of this municipality keeps the empty name.
func fillName(ctx context.Context, q *gen.Queries, id *uuid.UUID, name string) (string, error) {
	if name != "" || id == nil {
		return name, nil
	}
	n, err := q.FeedMemberName(ctx, *id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("feed: member name: %w", err)
	}
	return n, nil
}

// Actor gives the actor fields for a signed-in person: staff when they are an admin here or
// a platform super-admin, else a resident. The id is the membership (nil when there is none,
// e.g. a super-admin with no membership). The name is the display name, else the email.
// The handlers pass the fields of auth.Identity (feed does not import auth).
func Actor(role string, isPlatformAdmin bool, membershipID uuid.UUID, displayName, email string) (kind string, id *uuid.UUID, name string) {
	kind = ActorResident
	if role == "admin" || isPlatformAdmin {
		kind = ActorStaff
	}
	if membershipID != uuid.Nil {
		m := membershipID
		id = &m
	}
	name = displayName
	if name == "" {
		name = email
	}
	return kind, id, name
}

func pgID(id *uuid.UUID) pgtype.UUID {
	if id == nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: *id, Valid: true}
}
