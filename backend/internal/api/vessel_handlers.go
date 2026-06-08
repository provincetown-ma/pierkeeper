package api

import (
	"context"
	"errors"
)

// errVesselNotImplemented marks the vessel handlers that Task 9 replaces. These stubs
// exist only so *Server satisfies StrictServerInterface and the build passes after the
// Task 8 OpenAPI regeneration; the real implementations + route wiring land in Task 9.
var errVesselNotImplemented = errors.New("not implemented")

func (s *Server) ListVesselTypes(_ context.Context, _ ListVesselTypesRequestObject) (ListVesselTypesResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) ListMyVessels(_ context.Context, _ ListMyVesselsRequestObject) (ListMyVesselsResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) CreateVessel(_ context.Context, _ CreateVesselRequestObject) (CreateVesselResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) GetVessel(_ context.Context, _ GetVesselRequestObject) (GetVesselResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) UpdateVessel(_ context.Context, _ UpdateVesselRequestObject) (UpdateVesselResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) DeleteVessel(_ context.Context, _ DeleteVesselRequestObject) (DeleteVesselResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) ListMyInsurance(_ context.Context, _ ListMyInsuranceRequestObject) (ListMyInsuranceResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) CreateInsurance(_ context.Context, _ CreateInsuranceRequestObject) (CreateInsuranceResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) UpdateInsurance(_ context.Context, _ UpdateInsuranceRequestObject) (UpdateInsuranceResponseObject, error) {
	return nil, errVesselNotImplemented
}

func (s *Server) DeleteInsurance(_ context.Context, _ DeleteInsuranceRequestObject) (DeleteInsuranceResponseObject, error) {
	return nil, errVesselNotImplemented
}
