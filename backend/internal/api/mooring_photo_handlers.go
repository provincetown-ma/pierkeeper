package api

import (
	"context"
	"errors"
	"log/slog"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func mooringPhotoToAPI(p spatial.MooringPhoto) MooringPhoto {
	var uploadedBy *string
	if p.UploadedByName != "" {
		n := p.UploadedByName
		uploadedBy = &n
	}
	return MooringPhoto{
		Id:             p.ID,
		MooringId:      p.MooringID,
		InspectionId:   p.InspectionID,
		Kind:           MooringPhotoKind(p.Kind),
		Caption:        p.Caption,
		ContentType:    p.ContentType,
		SizeBytes:      p.SizeBytes,
		Width:          int(p.Width),
		Height:         int(p.Height),
		UploadedByName: uploadedBy,
		CreatedAt:      p.CreatedAt.UTC(),
		RemovedAt:      p.RemovedAt,
	}
}

func mooringPhotosToAPI(ps []spatial.MooringPhoto) []MooringPhoto {
	out := make([]MooringPhoto, 0, len(ps))
	for _, p := range ps {
		out = append(out, mooringPhotoToAPI(p))
	}
	return out
}

func (s *Server) ListAdminMooringPhotos(ctx context.Context, req ListAdminMooringPhotosRequestObject) (ListAdminMooringPhotosResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if req.Id == uuid.Nil {
		return ListAdminMooringPhotos400JSONResponse{Message: "Choose a valid mooring.", Field: fieldPtr("id")}, nil
	}
	var (
		list []spatial.MooringPhoto
		err  error
	)
	if req.Params.Archived != nil && *req.Params.Archived {
		list, err = s.spatial.ListArchivedMooringPhotosForAdmin(ctx, tid, req.Id, mooringActor(ctx))
	} else {
		list, err = s.spatial.ListMooringPhotosForAdmin(ctx, tid, req.Id, mooringActor(ctx))
	}
	if errors.Is(err, spatial.ErrMooringNotFound) {
		return ListAdminMooringPhotos404JSONResponse{Message: "We did not find that mooring."}, nil
	}
	if errors.Is(err, spatial.ErrForbidden) {
		return ListAdminMooringPhotos403Response{}, nil
	}
	if err != nil {
		slog.ErrorContext(ctx, "api: list admin mooring photos", "err", err)
		return nil, err
	}
	return ListAdminMooringPhotos200JSONResponse(mooringPhotosToAPI(list)), nil
}

func (s *Server) DeleteAdminMooringPhoto(ctx context.Context, req DeleteAdminMooringPhotoRequestObject) (DeleteAdminMooringPhotoResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if req.Id == uuid.Nil {
		return DeleteAdminMooringPhoto400JSONResponse{Message: "Choose a valid mooring.", Field: fieldPtr("id")}, nil
	}
	if req.PhotoId == uuid.Nil {
		return DeleteAdminMooringPhoto400JSONResponse{Message: "Choose a valid mooring photo.", Field: fieldPtr("photoId")}, nil
	}
	_, _, err := s.spatial.DeleteMooringPhoto(ctx, tid, req.Id, req.PhotoId, mooringActor(ctx))
	if errors.Is(err, spatial.ErrMooringNotFound) || errors.Is(err, spatial.ErrMooringPhotoNotFound) {
		return DeleteAdminMooringPhoto404JSONResponse{Message: "We did not find that mooring photo."}, nil
	}
	if errors.Is(err, spatial.ErrForbidden) {
		return DeleteAdminMooringPhoto403Response{}, nil
	}
	if err != nil {
		slog.ErrorContext(ctx, "api: delete admin mooring photo", "err", err)
		return nil, err
	}
	return DeleteAdminMooringPhoto204Response{}, nil
}

func (s *Server) RestoreAdminMooringPhoto(ctx context.Context, req RestoreAdminMooringPhotoRequestObject) (RestoreAdminMooringPhotoResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if req.Id == uuid.Nil {
		return RestoreAdminMooringPhoto400JSONResponse{Message: "Choose a valid mooring.", Field: fieldPtr("id")}, nil
	}
	if req.PhotoId == uuid.Nil {
		return RestoreAdminMooringPhoto400JSONResponse{Message: "Choose a valid mooring photo.", Field: fieldPtr("photoId")}, nil
	}
	p, err := s.spatial.RestoreMooringPhoto(ctx, tid, req.Id, req.PhotoId, mooringActor(ctx))
	if errors.Is(err, spatial.ErrMooringNotFound) || errors.Is(err, spatial.ErrMooringPhotoNotFound) {
		return RestoreAdminMooringPhoto404JSONResponse{Message: "We did not find that archived mooring photo."}, nil
	}
	if errors.Is(err, spatial.ErrForbidden) {
		return RestoreAdminMooringPhoto403Response{}, nil
	}
	if err != nil {
		slog.ErrorContext(ctx, "api: restore admin mooring photo", "err", err)
		return nil, err
	}
	return RestoreAdminMooringPhoto200JSONResponse(mooringPhotoToAPI(p)), nil
}

func (s *Server) ListHolderMooringPhotos(ctx context.Context, req ListHolderMooringPhotosRequestObject) (ListHolderMooringPhotosResponseObject, error) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return ListHolderMooringPhotos404Response{}, nil
	}
	actor, ok := auth.IdentityFrom(ctx)
	if !ok {
		return ListHolderMooringPhotos401Response{}, nil
	}
	if req.Id == uuid.Nil {
		return ListHolderMooringPhotos400JSONResponse{Message: "Choose a valid mooring.", Field: fieldPtr("id")}, nil
	}
	list, err := s.spatial.ListMooringPhotosForHolder(ctx, t.ID, req.Id, actor)
	if errors.Is(err, spatial.ErrMooringNotFound) {
		return ListHolderMooringPhotos404Response{}, nil
	}
	if errors.Is(err, spatial.ErrForbidden) || errors.Is(err, spatial.ErrNotMooringHolder) {
		return ListHolderMooringPhotos403Response{}, nil
	}
	if err != nil {
		slog.ErrorContext(ctx, "api: list holder mooring photos", "err", err)
		return nil, err
	}
	return ListHolderMooringPhotos200JSONResponse(mooringPhotosToAPI(list)), nil
}
