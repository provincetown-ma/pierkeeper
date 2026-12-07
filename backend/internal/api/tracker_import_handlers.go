package api

import (
	"context"

	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

// The tracker, export and import (#333): a file copies items from one instance to a different
// instance. The routes sit in the RequireSuperAdmin group; trackerActor checks again.

func exportFileOut(f tracker.ExportFile) TrackerExportFile {
	out := TrackerExportFile{
		Format: f.Format, Version: f.Version, ExportedAt: f.ExportedAt,
		Instance: TrackerExportInstance{Id: f.Instance.ID, Name: f.Instance.Name},
		Items:    make([]TrackerExportItem, 0, len(f.Items)),
	}
	for _, it := range f.Items {
		o := TrackerExportItem{
			Key: it.Key, Label: strPtrIfSet(it.Label), Number: it.Number, Kind: it.Kind, Title: it.Title,
			WhatItDoes: strPtrIfSet(it.WhatItDoes), HowItDoesIt: strPtrIfSet(it.HowItDoesIt), WhatHappened: strPtrIfSet(it.WhatHappened),
			WhatShouldHaveHappened: strPtrIfSet(it.WhatShouldHaveHappened), StepsToRecreate: strPtrIfSet(it.StepsToRecreate),
			Status: it.Status, DuplicateOf: strPtrIfSet(it.DuplicateOf), Priority: it.Priority, Areas: it.Areas,
			Verified: it.Verified, PartlyBuilt: it.PartlyBuilt, MunicipalitySlug: strPtrIfSet(it.MunicipalitySlug),
			PageUrl: strPtrIfSet(it.PageURL), ReporterName: it.ReporterName, GithubIssueNumber: it.GithubIssueNumber,
			CreatedAt: it.CreatedAt, Links: make([]TrackerExportLink, 0, len(it.Links)),
			Comments: make([]TrackerExportComment, 0, len(it.Comments)),
		}
		if o.Areas == nil {
			o.Areas = []string{}
		}
		for _, l := range it.Links {
			o.Links = append(o.Links, TrackerExportLink{Kind: l.Kind, Url: l.URL})
		}
		for _, c := range it.Comments {
			o.Comments = append(o.Comments, TrackerExportComment{Key: c.Key, AuthorName: c.AuthorName, Body: c.Body, CreatedAt: c.CreatedAt, EditedAt: c.EditedAt})
		}
		out.Items = append(out.Items, o)
	}
	return out
}

func exportFileIn(f TrackerExportFile) tracker.ExportFile {
	out := tracker.ExportFile{
		Format: f.Format, Version: f.Version, ExportedAt: f.ExportedAt,
		Instance: tracker.ExportInstance{ID: f.Instance.Id, Name: f.Instance.Name},
		Items:    make([]tracker.ExportItem, 0, len(f.Items)),
	}
	for _, it := range f.Items {
		o := tracker.ExportItem{
			Key: it.Key, Label: strOr(it.Label), Number: it.Number, Kind: it.Kind, Title: it.Title,
			WhatItDoes: strOr(it.WhatItDoes), HowItDoesIt: strOr(it.HowItDoesIt), WhatHappened: strOr(it.WhatHappened),
			WhatShouldHaveHappened: strOr(it.WhatShouldHaveHappened), StepsToRecreate: strOr(it.StepsToRecreate),
			Status: it.Status, DuplicateOf: strOr(it.DuplicateOf), Priority: it.Priority, Areas: it.Areas,
			Verified: it.Verified, PartlyBuilt: it.PartlyBuilt, MunicipalitySlug: strOr(it.MunicipalitySlug),
			PageURL: strOr(it.PageUrl), ReporterName: it.ReporterName, GithubIssueNumber: it.GithubIssueNumber,
			CreatedAt: it.CreatedAt,
		}
		for _, l := range it.Links {
			o.Links = append(o.Links, tracker.ExportLink{Kind: l.Kind, URL: l.Url})
		}
		for _, c := range it.Comments {
			o.Comments = append(o.Comments, tracker.ExportComment{Key: c.Key, AuthorName: c.AuthorName, Body: c.Body, CreatedAt: c.CreatedAt, EditedAt: c.EditedAt})
		}
		out.Items = append(out.Items, o)
	}
	return out
}

func (s *Server) ExportTrackerItems(ctx context.Context, req ExportTrackerItemsRequestObject) (ExportTrackerItemsResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return ExportTrackerItems403Response{}, nil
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
	file, err := s.tracker.Export(ctx, actor, f)
	if e, ok := trackerRefusal(err); ok {
		return ExportTrackerItems400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return ExportTrackerItems200JSONResponse(exportFileOut(file)), nil
}

func (s *Server) ImportTrackerItems(ctx context.Context, req ImportTrackerItemsRequestObject) (ImportTrackerItemsResponseObject, error) {
	actor, ok := s.trackerActor(ctx)
	if !ok {
		return ImportTrackerItems403Response{}, nil
	}
	if req.Body == nil {
		return ImportTrackerItems400JSONResponse{Message: "Choose the file to import."}, nil
	}
	res, err := s.tracker.Import(ctx, actor, exportFileIn(TrackerExportFile(*req.Body)))
	if e, ok := trackerRefusal(err); ok {
		return ImportTrackerItems400JSONResponse(e), nil
	} else if err != nil {
		return nil, err
	}
	return ImportTrackerItems200JSONResponse{Added: res.Added, Updated: res.Updated, Unchanged: res.Unchanged}, nil
}
