package api

import (
	"context"
	"errors"
	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
	"log/slog"
	"net/http"
)

func photoDraftAuth(ctx context.Context, staff bool) (uuid.UUID, *auth.Identity, int) {
	if staff {
		return adminChat(ctx)
	}
	tenant, ok := tenancy.FromContext(ctx)
	if !ok {
		return uuid.Nil, nil, 404
	}
	identity, ok := auth.IdentityFrom(ctx)
	if !ok {
		return uuid.Nil, nil, 401
	}
	return tenant.ID, identity, 0
}
func photoDraftToAPI(d vessels.PhotoDraft) VesselPhotoDraft {
	status := VesselPhotoDraftStatus("processing")
	if d.Ready {
		status = VesselPhotoDraftStatus("ready")
	}
	return VesselPhotoDraft{Id: d.ID, Status: status, ExpiresAt: d.ExpiresAt}
}
func photoDraftRefusal(err error) (int, string) {
	switch {
	case errors.Is(err, vessels.ErrPhotoDraftNotFound):
		return 404, "The attachment is no longer available."
	case errors.Is(err, vessels.ErrPhotoDraftExpired):
		return 410, "This upload expired or was cancelled. Retry the photo."
	case errors.Is(err, vessels.ErrPhotoDraftConflict):
		return 409, "This upload was already used or belongs to another file. Add the photo again."
	case errors.Is(err, vessels.ErrPhotoDraftQuota):
		return 429, "Too many unfinished photo uploads. Try again later."
	}
	if st, msg, _, ok := photoRefusal(err); ok {
		return st, msg
	}
	if st, msg, _, ok := chatRefusal(err); ok {
		return st, msg
	}
	return 0, ""
}
func (s *Server) handleVesselPhotoDraftUpload(w http.ResponseWriter, r *http.Request) {
	s.handlePhotoDraftUpload(w, r, false)
}
func (s *Server) handleAdminVesselPhotoDraftUpload(w http.ResponseWriter, r *http.Request) {
	s.handlePhotoDraftUpload(w, r, true)
}
func (s *Server) handlePhotoDraftUpload(w http.ResponseWriter, r *http.Request, staff bool) {
	tid, identity, status := photoDraftAuth(r.Context(), staff)
	if status != 0 {
		writeAPIError(w, status, "Sign in with access to this municipality.")
		return
	}
	vesselID, err := uuid.Parse(chi.URLParam(r, "id"))
	draftID, e := uuid.Parse(chi.URLParam(r, "draftId"))
	if err != nil || e != nil {
		writeAPIError(w, 404, "Not found.")
		return
	}
	upload, ok := readPhotoUpload(w, r)
	if !ok {
		return
	}
	draft, err := s.vessels.StagePhotoDraft(r.Context(), tid, identity.IdentityID, vesselID, draftID, staff, vesselActor(identity), upload)
	if err != nil {
		if st, msg := photoDraftRefusal(err); st != 0 {
			writeJSON(w, st, apiError(msg, "file"))
			return
		}
		slog.Error("photo draft upload", "req", middleware.GetReqID(r.Context()), "err", err)
		writeAPIError(w, 500, "The photo could not be uploaded. Try again.")
		return
	}
	writeJSON(w, http.StatusCreated, photoDraftToAPI(draft))
}

func (s *Server) getPhotoDraft(ctx context.Context, vesselID, draftID uuid.UUID, staff bool) (VesselPhotoDraft, int, error) {
	tid, identity, status := photoDraftAuth(ctx, staff)
	if status != 0 {
		return VesselPhotoDraft{}, status, nil
	}
	draft, err := s.vessels.GetPhotoDraft(ctx, tid, identity.IdentityID, vesselID, draftID, staff)
	if err != nil {
		st, _ := photoDraftRefusal(err)
		if st == 0 {
			return VesselPhotoDraft{}, 0, err
		}
		if st == 409 {
			st = 410
		}
		return VesselPhotoDraft{}, st, nil
	}
	return photoDraftToAPI(draft), 0, nil
}
func (s *Server) GetVesselPhotoDraft(ctx context.Context, req GetVesselPhotoDraftRequestObject) (GetVesselPhotoDraftResponseObject, error) {
	out, status, err := s.getPhotoDraft(ctx, req.Id, req.DraftId, false)
	if err != nil {
		return nil, err
	}
	switch status {
	case 0:
		return GetVesselPhotoDraft200JSONResponse(out), nil
	case 401:
		return GetVesselPhotoDraft401Response{}, nil
	case 403:
		return GetVesselPhotoDraft403Response{}, nil
	case 410:
		return GetVesselPhotoDraft410Response{}, nil
	default:
		return GetVesselPhotoDraft404Response{}, nil
	}
}
func (s *Server) GetAdminVesselPhotoDraft(ctx context.Context, req GetAdminVesselPhotoDraftRequestObject) (GetAdminVesselPhotoDraftResponseObject, error) {
	out, status, err := s.getPhotoDraft(ctx, req.Id, req.DraftId, true)
	if err != nil {
		return nil, err
	}
	switch status {
	case 0:
		return GetAdminVesselPhotoDraft200JSONResponse(out), nil
	case 401:
		return GetAdminVesselPhotoDraft401Response{}, nil
	case 403:
		return GetAdminVesselPhotoDraft403Response{}, nil
	case 410:
		return GetAdminVesselPhotoDraft410Response{}, nil
	default:
		return GetAdminVesselPhotoDraft404Response{}, nil
	}
}
func (s *Server) discardPhotoDraft(ctx context.Context, vesselID, draftID uuid.UUID, staff bool) (int, error) {
	tid, identity, status := photoDraftAuth(ctx, staff)
	if status != 0 {
		return status, nil
	}
	err := s.vessels.DiscardPhotoDraft(ctx, tid, identity.IdentityID, vesselID, draftID, staff)
	if err != nil {
		return 0, err
	}
	return 0, nil
}
func (s *Server) DiscardVesselPhotoDraft(ctx context.Context, req DiscardVesselPhotoDraftRequestObject) (DiscardVesselPhotoDraftResponseObject, error) {
	status, err := s.discardPhotoDraft(ctx, req.Id, req.DraftId, false)
	if err != nil {
		return nil, err
	}
	switch status {
	case 0:
		return DiscardVesselPhotoDraft204Response{}, nil
	case 401:
		return DiscardVesselPhotoDraft401Response{}, nil
	case 403:
		return DiscardVesselPhotoDraft403Response{}, nil
	default:
		return DiscardVesselPhotoDraft404Response{}, nil
	}
}
func (s *Server) DiscardAdminVesselPhotoDraft(ctx context.Context, req DiscardAdminVesselPhotoDraftRequestObject) (DiscardAdminVesselPhotoDraftResponseObject, error) {
	status, err := s.discardPhotoDraft(ctx, req.Id, req.DraftId, true)
	if err != nil {
		return nil, err
	}
	switch status {
	case 0:
		return DiscardAdminVesselPhotoDraft204Response{}, nil
	case 401:
		return DiscardAdminVesselPhotoDraft401Response{}, nil
	case 403:
		return DiscardAdminVesselPhotoDraft403Response{}, nil
	default:
		return DiscardAdminVesselPhotoDraft404Response{}, nil
	}
}
