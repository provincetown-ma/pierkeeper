package api

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
)

// SetPublicWaitlistsEnabled is a deployment gate, independent of municipal approval.
// It defaults to false. Enabling requires separate rollout approval.
func (s *Server) SetPublicWaitlistsEnabled(enabled bool) { s.publicWaitlistsEnabled = enabled }

func (s *Server) GetPublicWaitlist(ctx context.Context, req GetPublicWaitlistRequestObject) (GetPublicWaitlistResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok || !s.publicWaitlistsEnabled {
		return GetPublicWaitlist404Response{}, nil
	}
	out := make([]PublicWaitlistEntry, 0)
	enabled := false
	err := s.store.WithTenantTx(ctx, t.ID, func(q *gen.Queries) error {
		var err error
		enabled, err = q.PublicWaitlistEnabled(ctx, t.ID)
		if err != nil || !enabled {
			return err
		}
		rows, err := q.ListPublicWaitlist(ctx, gen.ListPublicWaitlistParams{TenantID: t.ID, PermitTypeID: req.Params.PermitTypeId})
		if err != nil {
			return err
		}
		for _, row := range rows {
			if entry, ok := projectPublicWaitlist(row); ok {
				out = append(out, entry)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if !enabled {
		return GetPublicWaitlist404Response{}, nil
	}
	return GetPublicWaitlist200JSONResponse(out), nil
}

// Explicit projection: never serialize an application, identity, vessel or profile DTO.
func projectPublicWaitlist(row gen.ListPublicWaitlistRow) (PublicWaitlistEntry, bool) {
	var details PublicWaitlistDetails
	// Missing suppression flag fails closed, including malformed legacy/operator data.
	var flags struct {
		Suppressed *bool `json:"suppressed"`
	}
	if json.Unmarshal(row.PublicWaitlistDetails, &flags) != nil || flags.Suppressed == nil || *flags.Suppressed {
		return PublicWaitlistEntry{}, false
	}
	if json.Unmarshal(row.PublicWaitlistDetails, &details) != nil || !validPublicDetails(details) {
		return PublicWaitlistEntry{}, false
	}
	entry := PublicWaitlistEntry{Position: int(row.Position), FirstName: details.FirstName, LastName: details.LastName, Town: details.Town,
		VesselLengthFt: row.VesselLoaFt, VesselDraftFt: row.VesselDraftFt, VesselWeightLb: details.VesselWeightLb}
	if row.RejectedMooringOffers != nil {
		n := int(*row.RejectedMooringOffers)
		entry.Deferrals = &n
	}
	if row.WaitlistedAt.Valid {
		at := row.WaitlistedAt.Time.UTC().Format(time.RFC3339)
		entry.WaitlistedAt = &at
	}
	for _, field := range details.RedactedFields {
		switch string(field) {
		case "firstName":
			entry.FirstName = nil
		case "lastName":
			entry.LastName = nil
		case "town":
			entry.Town = nil
		case "vesselLengthFt":
			entry.VesselLengthFt = nil
		case "vesselDraftFt":
			entry.VesselDraftFt = nil
		case "vesselWeightLb":
			entry.VesselWeightLb = nil
		case "waitlistedAt":
			entry.WaitlistedAt = nil
		case "deferrals":
			entry.Deferrals = nil
		}
	}
	return entry, true
}

func validPublicDetails(d PublicWaitlistDetails) bool {
	if d.Suppressed == nil || d.RedactedFields == nil {
		return false
	}
	for _, v := range []*string{d.FirstName, d.LastName, d.Town} {
		if v != nil && (len([]rune(*v)) > 200 || strings.TrimSpace(*v) == "") {
			return false
		}
	}
	if d.VesselWeightLb != nil && (*d.VesselWeightLb < 0 || math.IsNaN(*d.VesselWeightLb) || math.IsInf(*d.VesselWeightLb, 0)) {
		return false
	}
	if d.Deferrals != nil && (*d.Deferrals < 0 || int64(*d.Deferrals) > math.MaxInt32) {
		return false
	}
	for _, field := range d.RedactedFields {
		switch string(field) {
		case "firstName", "lastName", "town", "vesselLengthFt", "vesselDraftFt", "vesselWeightLb", "waitlistedAt", "deferrals":
		default:
			return false
		}
	}
	return true
}

func (s *Server) SetPublicWaitlistDetails(ctx context.Context, req SetPublicWaitlistDetailsRequestObject) (SetPublicWaitlistDetailsResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	actor, authenticated := auth.IdentityFrom(ctx)
	if !ok || !authenticated {
		return nil, errNoTenant
	}
	if req.Body == nil || !validPublicDetails(*req.Body) {
		return SetPublicWaitlistDetails400JSONResponse{Message: "Enter valid verified publication details."}, nil
	}
	data, err := json.Marshal(req.Body)
	if err != nil {
		return nil, err
	}
	var count *int32
	if req.Body.Deferrals != nil {
		n := int32(*req.Body.Deferrals)
		count = &n
	}
	missing := errors.New("application missing")
	err = s.store.WithTenantTx(ctx, t.ID, func(q *gen.Queries) error {
		n, err := q.SetPublicWaitlistDetails(ctx, gen.SetPublicWaitlistDetailsParams{TenantID: t.ID, ID: req.Id, Details: data, Deferrals: count})
		if err != nil {
			return err
		}
		if n == 0 {
			return missing
		}
		// Audit the action without copying public or private personal fields into logs.
		detail, _ := json.Marshal(map[string]any{"applicationId": req.Id, "suppressed": req.Body.Suppressed, "redactedFields": req.Body.RedactedFields})
		if err := q.InsertAdminAudit(ctx, gen.InsertAdminAuditParams{
			TenantID:        t.ID,
			ActorUserID:     pgtype.UUID{Bytes: actor.MembershipID, Valid: actor.MembershipID != uuid.Nil},
			ActorIdentityID: pgtype.UUID{Bytes: actor.IdentityID, Valid: actor.IdentityID != uuid.Nil},
			ActorEmail:      actor.Email,
			Action:          "waitlist.publication.updated",
			Detail:          detail,
		}); err != nil {
			return err
		}
		return feed.RecordActing(ctx, q, t.ID, feed.Event{Kind: "waitlist.publication.updated", ApplicationID: &req.Id, Link: "/admin/permits/" + req.Id.String()}, func(name string) string { return name + " updated waitlist publication details" })
	})
	if errors.Is(err, missing) {
		return SetPublicWaitlistDetails404Response{}, nil
	}
	if err != nil {
		return nil, err
	}
	return SetPublicWaitlistDetails204Response{}, nil
}

func (s *Server) ListPublicWaitlists(ctx context.Context, req ListPublicWaitlistsRequestObject) (ListPublicWaitlistsResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok || !s.publicWaitlistsEnabled {
		return ListPublicWaitlists404Response{}, nil
	}
	enabled := false
	out := make([]PublicWaitlistType, 0)
	err := s.store.WithTenantTx(ctx, t.ID, func(q *gen.Queries) error {
		var err error
		enabled, err = q.PublicWaitlistEnabled(ctx, t.ID)
		if err != nil || !enabled {
			return err
		}
		rows, err := q.ListPublicWaitlistTypes(ctx, t.ID)
		if err != nil {
			return err
		}
		for _, row := range rows {
			out = append(out, PublicWaitlistType{Id: row.ID, Name: row.Name})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if !enabled {
		return ListPublicWaitlists404Response{}, nil
	}
	return ListPublicWaitlists200JSONResponse(out), nil
}
