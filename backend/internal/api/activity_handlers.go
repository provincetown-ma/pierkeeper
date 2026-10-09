package api

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
)

// ListActivity reads the municipality's activity feed: a page by id, or the live window
// (since). A bad filter is a 400 that names the parameter. The apex has no feed (404).
func (s *Server) ListActivity(ctx context.Context, req ListActivityRequestObject) (ListActivityResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return ListActivity404Response{}, nil
	}
	p := req.Params
	f := feed.Filter{
		Since: p.Since, Before: p.Before, From: p.From, To: p.To,
		Person: p.Person, Vessel: p.Vessel,
		IncludeMinor: p.Minor == nil || *p.Minor, Limit: p.Limit,
	}
	if p.SinceKey != nil {
		f.SinceKey = *p.SinceKey
	}
	if p.Categories != nil {
		f.Categories = feed.SplitCategories(*p.Categories)
	}
	if p.Q != nil {
		f.Q = *p.Q
	}
	if p.Order != nil {
		f.Order = string(*p.Order)
	}
	page, err := s.feed.List(ctx, tid, f)
	if fe, ok := feed.AsError(err); ok {
		return ListActivity400JSONResponse{Message: fe.Message, Field: fieldPtr(fe.Field)}, nil
	}
	if err != nil {
		return nil, err
	}
	out := ListActivity200JSONResponse{
		Items:            make([]ActivityItem, 0, len(page.Items)),
		LatestRecordedAt: page.LatestRecordedAt,
		NextBefore:       page.NextBefore,
	}
	if page.NextSinceKey != "" {
		k := page.NextSinceKey
		out.NextSinceKey = &k
	}
	for _, r := range page.Items {
		out.Items = append(out.Items, activityItemToAPI(r))
	}
	return out, nil
}

// GetActivityCounts returns the number of feed rows per category, for the filter chips.
func (s *Server) GetActivityCounts(ctx context.Context, req GetActivityCountsRequestObject) (GetActivityCountsResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return GetActivityCounts404Response{}, nil
	}
	p := req.Params
	f := feed.Filter{
		From: p.From, To: p.To, Person: p.Person, Vessel: p.Vessel,
		IncludeMinor: p.Minor == nil || *p.Minor,
	}
	if p.Q != nil {
		f.Q = *p.Q
	}
	counts, err := s.feed.Counts(ctx, tid, f)
	if fe, ok := feed.AsError(err); ok {
		return GetActivityCounts400JSONResponse{Message: fe.Message, Field: fieldPtr(fe.Field)}, nil
	}
	if err != nil {
		return nil, err
	}
	out := GetActivityCounts200JSONResponse{Counts: make(map[string]int, len(counts))}
	for c, n := range counts {
		out.Counts[c] = int(n)
	}
	return out, nil
}

func activityItemToAPI(r gen.ActivityFeed) ActivityItem {
	detail := map[string]interface{}{}
	if len(r.Detail) > 0 {
		_ = json.Unmarshal(r.Detail, &detail)
	}
	return ActivityItem{
		Id: r.ID, OccurredAt: r.OccurredAt.Time, RecordedAt: r.RecordedAt.Time,
		Kind: r.Kind, Category: ActivityItemCategory(r.Category), Prominence: ActivityItemProminence(r.Prominence),
		ActorKind: ActivityItemActorKind(r.ActorKind), ActorUserId: pgUUIDPtr(r.ActorUserID), ActorName: r.ActorName,
		SubjectUserId: pgUUIDPtr(r.SubjectUserID), SubjectName: r.SubjectName,
		VesselId: pgUUIDPtr(r.VesselID), VesselName: r.VesselName,
		ApplicationId: pgUUIDPtr(r.ApplicationID), PermitId: pgUUIDPtr(r.PermitID), InvoiceId: pgUUIDPtr(r.InvoiceID),
		Summary: r.Summary, Link: r.Link, Detail: detail,
	}
}

func pgUUIDPtr(u pgtype.UUID) *uuid.UUID {
	if !u.Valid {
		return nil
	}
	v := uuid.UUID(u.Bytes)
	return &v
}
