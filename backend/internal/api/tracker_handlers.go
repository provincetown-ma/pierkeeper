package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

// The tracker of the platform console (#301). The routes sit in the RequireSuperAdmin group;
// trackerActor checks again (defense in depth). The middleware already refuses a blocked
// account: resolveIdentity gives no principal unless the identity is active.

// SetTracker wires the tracker service (cmd/server and the e2e tests).
func (s *Server) SetTracker(t *tracker.Service) { s.tracker = t }

// trackerActor is the super user acting. false when there is none, or when no tracker service
// is wired (a test server built without it).
func (s *Server) trackerActor(ctx context.Context) (tracker.Actor, bool) {
	a, ok := platformActor(ctx)
	return tracker.Actor{ID: a.ID, Email: a.Email}, ok && s.tracker != nil
}

// trackerRefusal splits a service error: a rule's refusal (400, safe to show), else nil.
func trackerRefusal(err error) (ErrorResponse, bool) {
	var r *tracker.Refusal
	if !errors.As(err, &r) {
		return ErrorResponse{}, false
	}
	e := ErrorResponse{Message: r.Message}
	if r.Field != "" {
		e.Field = &r.Field
	}
	return e, true
}

func optStr(v *string) string {
	if v == nil {
		return ""
	}
	return *v
}

func trackerFields(in TrackerItemInput) tracker.Fields {
	f := tracker.Fields{
		Kind: string(in.Kind), Title: in.Title, WhatItDoes: optStr(in.WhatItDoes), HowItDoesIt: optStr(in.HowItDoesIt),
		WhatHappened: optStr(in.WhatHappened), WhatShouldHaveHappened: optStr(in.WhatShouldHaveHappened),
		StepsToRecreate: optStr(in.StepsToRecreate), PageURL: optStr(in.PageUrl), Areas: []string{},
	}
	if in.Priority != nil {
		p := string(*in.Priority)
		f.Priority = &p
	}
	if in.Areas != nil {
		for _, a := range *in.Areas {
			f.Areas = append(f.Areas, string(a))
		}
	}
	if in.MunicipalityId != nil {
		id := uuid.UUID(*in.MunicipalityId)
		f.TenantID = &id
	}
	return f
}

func trackerAreas(in []string) []TrackerArea {
	out := make([]TrackerArea, 0, len(in))
	for _, a := range in {
		out = append(out, TrackerArea(a))
	}
	return out
}

func trackerPriority(p *string) *TrackerPriority {
	if p == nil {
		return nil
	}
	v := TrackerPriority(*p)
	return &v
}

func trackerSummary(r gen.ListTrackerItemsRow) TrackerItemSummary {
	return TrackerItemSummary{
		Id: r.ID, Number: r.Number, Kind: TrackerKind(r.Kind), Title: r.Title, Status: TrackerStatus(r.Status),
		Priority: trackerPriority(r.Priority), Areas: trackerAreas(r.Areas), Verified: r.Verified,
		PartlyBuilt: r.PartlyBuilt, ReporterName: r.ReporterName, Source: TrackerSource(r.Source),
		CreatedAt: r.CreatedAt.Time, UpdatedAt: r.UpdatedAt.Time,
	}
}

func trackerItemOut(it tracker.Item) TrackerItem {
	r := it.GetTrackerItemByNumberRow
	out := TrackerItem{
		Id: r.ID, Number: r.Number, Kind: TrackerKind(r.Kind), Title: r.Title, Status: TrackerStatus(r.Status),
		Priority: trackerPriority(r.Priority), Areas: trackerAreas(r.Areas), Verified: r.Verified,
		PartlyBuilt: r.PartlyBuilt, ReporterName: r.ReporterName, Source: TrackerSource(r.Source),
		CreatedAt: r.CreatedAt.Time, UpdatedAt: r.UpdatedAt.Time, ClosedAt: tsPtr(r.ClosedAt),
		WhatItDoes: r.WhatItDoes, HowItDoesIt: r.HowItDoesIt, WhatHappened: r.WhatHappened,
		WhatShouldHaveHappened: r.WhatShouldHaveHappened, StepsToRecreate: r.StepsToRecreate,
		PageUrl: r.PageUrl, DuplicateOf: r.DuplicateOfNumber, GithubIssueNumber: r.GithubIssueNumber,
		Links: make([]TrackerLink, 0, len(it.Links)),
	}
	if r.TenantID.Valid && r.MunicipalitySlug != nil && r.MunicipalityName != nil {
		out.Municipality = &TrackerMunicipality{Id: uuid.UUID(r.TenantID.Bytes), Slug: *r.MunicipalitySlug, Name: *r.MunicipalityName}
	}
	for _, l := range it.Links {
		out.Links = append(out.Links, TrackerLink{Id: l.ID, Kind: TrackerLinkKind(l.Kind), Url: l.Url, CreatedAt: l.CreatedAt.Time})
	}
	return out
}

func (s *Server) ListTrackerItems(ctx context.Context, req ListTrackerItemsRequestObject) (ListTrackerItemsResponseObject, error) {
	if _, ok := s.trackerActor(ctx); !ok {
		return ListTrackerItems403Response{}, nil
	}
	f := tracker.Filter{Q: req.Params.Q}
	if v := req.Params.Kind; v != nil {
		k := string(*v)
		f.Kind = &k
	}
	if v := req.Params.Status; v != nil {
		st := string(*v)
		f.Status = &st
	}
	if v := req.Params.Priority; v != nil {
		p := string(*v)
		f.Priority = &p
	}
	if v := req.Params.Area; v != nil {
		a := string(*v)
		f.Area = &a
	}
	rows, err := s.tracker.List(ctx, f)
	if e, ok := trackerRefusal(err); ok {
		return ListTrackerItems400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	out := make(ListTrackerItems200JSONResponse, 0, len(rows))
	for _, r := range rows {
		out = append(out, trackerSummary(r))
	}
	return out, nil
}

func (s *Server) CreateTrackerItem(ctx context.Context, req CreateTrackerItemRequestObject) (CreateTrackerItemResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return CreateTrackerItem403Response{}, nil
	}
	if req.Body == nil {
		return CreateTrackerItem400JSONResponse{Message: "Send the item."}, nil
	}
	it, err := s.tracker.Create(ctx, actor, trackerFields(TrackerItemInput(*req.Body)))
	if e, ok := trackerRefusal(err); ok {
		return CreateTrackerItem400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return CreateTrackerItem201JSONResponse(trackerItemOut(it)), nil
}

func (s *Server) GetTrackerItem(ctx context.Context, req GetTrackerItemRequestObject) (GetTrackerItemResponseObject, error) {
	if _, ok := s.trackerActor(ctx); !ok {
		return GetTrackerItem403Response{}, nil
	}
	it, err := s.tracker.Get(ctx, req.Number)
	if errors.Is(err, tracker.ErrNotFound) {
		return GetTrackerItem404Response{}, nil
	} else if err != nil {
		return nil, err
	}
	return GetTrackerItem200JSONResponse(trackerItemOut(it)), nil
}

func (s *Server) UpdateTrackerItem(ctx context.Context, req UpdateTrackerItemRequestObject) (UpdateTrackerItemResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return UpdateTrackerItem403Response{}, nil
	}
	if req.Body == nil {
		return UpdateTrackerItem400JSONResponse{Message: "Send the item."}, nil
	}
	b := req.Body
	u := tracker.Update{
		Fields: trackerFields(TrackerItemInput{
			Kind: b.Kind, Title: b.Title, WhatItDoes: b.WhatItDoes, HowItDoesIt: b.HowItDoesIt,
			WhatHappened: b.WhatHappened, WhatShouldHaveHappened: b.WhatShouldHaveHappened,
			StepsToRecreate: b.StepsToRecreate, Priority: b.Priority, Areas: &b.Areas,
			MunicipalityId: b.MunicipalityId, PageUrl: b.PageUrl,
		}),
		Status: string(b.Status), DuplicateOf: b.DuplicateOf, Verified: b.Verified, PartlyBuilt: b.PartlyBuilt,
	}
	it, err := s.tracker.Update(ctx, actor, req.Number, u)
	if errors.Is(err, tracker.ErrNotFound) {
		return UpdateTrackerItem404Response{}, nil
	} else if e, ok := trackerRefusal(err); ok {
		return UpdateTrackerItem400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return UpdateTrackerItem200JSONResponse(trackerItemOut(it)), nil
}

func (s *Server) AddTrackerItemLink(ctx context.Context, req AddTrackerItemLinkRequestObject) (AddTrackerItemLinkResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return AddTrackerItemLink403Response{}, nil
	}
	if req.Body == nil {
		return AddTrackerItemLink400JSONResponse{Message: "Send the address."}, nil
	}
	it, err := s.tracker.AddLink(ctx, actor, req.Number, req.Body.Url)
	if errors.Is(err, tracker.ErrNotFound) {
		return AddTrackerItemLink404Response{}, nil
	} else if e, ok := trackerRefusal(err); ok {
		return AddTrackerItemLink400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return AddTrackerItemLink200JSONResponse(trackerItemOut(it)), nil
}

func (s *Server) RemoveTrackerItemLink(ctx context.Context, req RemoveTrackerItemLinkRequestObject) (RemoveTrackerItemLinkResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return RemoveTrackerItemLink403Response{}, nil
	}
	it, err := s.tracker.RemoveLink(ctx, actor, req.Number, uuid.UUID(req.LinkId))
	if errors.Is(err, tracker.ErrNotFound) {
		return RemoveTrackerItemLink404Response{}, nil
	} else if err != nil {
		return nil, err
	}
	return RemoveTrackerItemLink200JSONResponse(trackerItemOut(it)), nil
}

// ---------- comments, history and emails (#303) ----------

func trackerTimelineOut(in []tracker.Entry) []TrackerTimelineEntry {
	out := make([]TrackerTimelineEntry, 0, len(in))
	for _, e := range in {
		en := TrackerTimelineEntry{
			Id: e.ID, Type: TrackerTimelineEntryType(e.Type), At: e.At, ActorName: e.ActorName,
			EditedAt: e.EditedAt, Mine: e.Mine, Changes: make([]TrackerChange, 0, len(e.Changes)),
		}
		if e.Type == "comment" {
			b := e.Body
			en.Body = &b
		}
		for _, c := range e.Changes {
			en.Changes = append(en.Changes, TrackerChange{Field: c.Field, From: c.From, To: c.To})
		}
		out = append(out, en)
	}
	return out
}

func (s *Server) GetTrackerTimeline(ctx context.Context, req GetTrackerTimelineRequestObject) (GetTrackerTimelineResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return GetTrackerTimeline403Response{}, nil
	}
	tl, err := s.tracker.Timeline(ctx, actor.ID, req.Number)
	if errors.Is(err, tracker.ErrNotFound) {
		return GetTrackerTimeline404Response{}, nil
	} else if err != nil {
		return nil, err
	}
	return GetTrackerTimeline200JSONResponse(trackerTimelineOut(tl)), nil
}

func (s *Server) AddTrackerComment(ctx context.Context, req AddTrackerCommentRequestObject) (AddTrackerCommentResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return AddTrackerComment403Response{}, nil
	}
	if req.Body == nil {
		return AddTrackerComment400JSONResponse{Message: "Send the comment."}, nil
	}
	tl, err := s.tracker.AddComment(ctx, actor, req.Number, req.Body.Body)
	if errors.Is(err, tracker.ErrNotFound) {
		return AddTrackerComment404Response{}, nil
	} else if e, ok := trackerRefusal(err); ok {
		return AddTrackerComment400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return AddTrackerComment201JSONResponse(trackerTimelineOut(tl)), nil
}

func (s *Server) UpdateTrackerComment(ctx context.Context, req UpdateTrackerCommentRequestObject) (UpdateTrackerCommentResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return UpdateTrackerComment403JSONResponse{Message: "Only a super user can do this."}, nil
	}
	if req.Body == nil {
		return UpdateTrackerComment400JSONResponse{Message: "Send the comment."}, nil
	}
	tl, err := s.tracker.EditComment(ctx, actor, req.Number, uuid.UUID(req.CommentId), req.Body.Body)
	var r *tracker.Refusal
	switch {
	case errors.Is(err, tracker.ErrNotFound):
		return UpdateTrackerComment404Response{}, nil
	case errors.As(err, &r) && r.Status == http.StatusForbidden:
		return UpdateTrackerComment403JSONResponse{Message: r.Message}, nil
	}
	if e, ok := trackerRefusal(err); ok {
		return UpdateTrackerComment400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return UpdateTrackerComment200JSONResponse(trackerTimelineOut(tl)), nil
}

func (s *Server) GetTrackerEmailSettings(ctx context.Context, _ GetTrackerEmailSettingsRequestObject) (GetTrackerEmailSettingsResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return GetTrackerEmailSettings403Response{}, nil
	}
	on, err := s.tracker.EmailsEnabled(ctx, actor.ID)
	if err != nil {
		return nil, err
	}
	return GetTrackerEmailSettings200JSONResponse{EmailsEnabled: on}, nil
}

func (s *Server) UpdateTrackerEmailSettings(ctx context.Context, req UpdateTrackerEmailSettingsRequestObject) (UpdateTrackerEmailSettingsResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return UpdateTrackerEmailSettings403Response{}, nil
	}
	if req.Body == nil {
		return UpdateTrackerEmailSettings400JSONResponse{Message: "Send the setting."}, nil
	}
	on, err := s.tracker.SetEmails(ctx, actor, req.Body.EmailsEnabled)
	if e, ok := trackerRefusal(err); ok {
		return UpdateTrackerEmailSettings400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return UpdateTrackerEmailSettings200JSONResponse{EmailsEnabled: on}, nil
}
