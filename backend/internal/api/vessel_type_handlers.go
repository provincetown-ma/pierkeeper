package api

import (
	"context"
	"errors"
)

// Minimal stubs so *Server satisfies StrictServerInterface; Task 4 replaces them.

func (s *Server) ListAdminVesselTypes(ctx context.Context, request ListAdminVesselTypesRequestObject) (ListAdminVesselTypesResponseObject, error) {
	return nil, errors.New("not implemented")
}

func (s *Server) CreateVesselType(ctx context.Context, request CreateVesselTypeRequestObject) (CreateVesselTypeResponseObject, error) {
	return nil, errors.New("not implemented")
}

func (s *Server) GetAdminVesselType(ctx context.Context, request GetAdminVesselTypeRequestObject) (GetAdminVesselTypeResponseObject, error) {
	return nil, errors.New("not implemented")
}

func (s *Server) DeleteVesselType(ctx context.Context, request DeleteVesselTypeRequestObject) (DeleteVesselTypeResponseObject, error) {
	return nil, errors.New("not implemented")
}

func (s *Server) UpdateVesselType(ctx context.Context, request UpdateVesselTypeRequestObject) (UpdateVesselTypeResponseObject, error) {
	return nil, errors.New("not implemented")
}
