package api

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/spatial"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func marshalGeom(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// marshalGeomPtr marshals an optional GeoJSON object for a partial update: nil in →
// nil out (the column is left unchanged via COALESCE).
func marshalGeomPtr(v *map[string]interface{}) *string {
	if v == nil {
		return nil
	}
	s := marshalGeom(*v)
	return &s
}

func strOrEmpty(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// tenantID returns the resolved tenant for harbor-admin routes (admins act on their
// own tenant at the tenant host). Returns false in platform context.
func adminTenant(ctx context.Context) (uuid.UUID, bool) {
	t, ok := tenancy.FromContext(ctx)
	if !ok {
		return uuid.Nil, false
	}
	return t.ID, true
}

func areaToAPI(a spatial.Area) Area {
	return Area{Id: a.ID, Name: a.Name, Geom: geomToMap(a.GeomJSON)}
}

func mooringToAPI(m spatial.Mooring) Mooring {
	out := Mooring{Id: m.ID, Geom: geomToMap(m.GeomJSON), Status: m.Status, Label: &m.Label, ReservedRadiusM: f32p(m.ReservedRadiusM)}
	if m.OwnerUserID != nil {
		if id, err := uuid.Parse(*m.OwnerUserID); err == nil {
			out.OwnerUserId = &id
		}
	}
	return out
}

// ---- settings / boundary / users ----

func (s *Server) PutHarborSettings(ctx context.Context, req PutHarborSettingsRequestObject) (PutHarborSettingsResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	b := req.Body
	// The upsert is a full overwrite of a NOT NULL column, so a missing allowance must
	// resolve to the default rather than 0.
	allowance := spatial.DefaultSwingAllowanceM
	if b.MooringSwingAllowanceM != nil {
		allowance = float64(*b.MooringSwingAllowanceM)
	}
	// The upsert is a full overwrite, so an omitted margin must keep the existing tuned value
	// (read it first, mirroring platform.SetLocation) rather than reset to the default.
	margin, err := s.spatial.GetDepthSafetyMargin(ctx, tid)
	if err != nil {
		return nil, err
	}
	if b.DepthSafetyMarginM != nil {
		margin = float64(*b.DepthSafetyMarginM)
	}
	// Depth unit (display only): omitted ⇒ keep the existing tuned value (read-first).
	depthUnit, err := s.spatial.GetDepthUnit(ctx, tid)
	if err != nil {
		return nil, err
	}
	if b.DepthUnit != nil {
		depthUnit = string(*b.DepthUnit)
	}
	if err := s.spatial.UpsertSettings(ctx, tid, float64(b.DefaultReservedRadiusM), b.OwnershipVisibility, f64p(b.CenterLng), f64p(b.CenterLat), float64(b.DefaultZoom), allowance, margin, depthUnit); err != nil {
		return nil, err
	}
	return PutHarborSettings204Response{}, nil
}

func harborToAPI(h spatial.Harbor) Harbor {
	return Harbor{Id: h.ID, Name: h.Name, Geom: geomToMap(h.GeomJSON)}
}

func (s *Server) ListHarbors(ctx context.Context, _ ListHarborsRequestObject) (ListHarborsResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	hs, err := s.spatial.ListHarbors(ctx, tid)
	if err != nil {
		return nil, err
	}
	out := make([]Harbor, 0, len(hs))
	for _, h := range hs {
		out = append(out, harborToAPI(h))
	}
	return ListHarbors200JSONResponse(out), nil
}

func (s *Server) CreateHarbor(ctx context.Context, req CreateHarborRequestObject) (CreateHarborResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	h, err := s.spatial.CreateHarbor(ctx, tid, req.Body.Name, marshalGeom(req.Body.Geom))
	if err != nil {
		return nil, err
	}
	return CreateHarbor200JSONResponse(harborToAPI(h)), nil
}

func (s *Server) UpdateHarbor(ctx context.Context, req UpdateHarborRequestObject) (UpdateHarborResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	var geom *string
	if req.Body.Geom != nil {
		g := marshalGeom(*req.Body.Geom)
		geom = &g
	}
	if err := s.spatial.UpdateHarbor(ctx, tid, req.Id, req.Body.Name, geom); err != nil {
		return nil, err
	}
	return UpdateHarbor204Response{}, nil
}

func (s *Server) DeleteHarbor(ctx context.Context, req DeleteHarborRequestObject) (DeleteHarborResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if err := s.spatial.DeleteHarbor(ctx, tid, req.Id); err != nil {
		return nil, err
	}
	return DeleteHarbor204Response{}, nil
}

func (s *Server) ListHarborUsers(ctx context.Context, _ ListHarborUsersRequestObject) (ListHarborUsersResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	users, err := s.spatial.ListUsersForPicker(ctx, tid)
	if err != nil {
		return nil, err
	}
	out := make([]PickerUser, 0, len(users))
	for _, u := range users {
		out = append(out, PickerUser{Id: u.ID, Email: u.Email, DisplayName: u.DisplayName})
	}
	return ListHarborUsers200JSONResponse(out), nil
}

// ---- restricted areas ----

func (s *Server) ListRestrictedAreas(ctx context.Context, _ ListRestrictedAreasRequestObject) (ListRestrictedAreasResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	rows, err := s.spatial.ListRestrictedAreas(ctx, tid)
	if err != nil {
		return nil, err
	}
	out := make([]Area, 0, len(rows))
	for _, a := range rows {
		out = append(out, areaToAPI(a))
	}
	return ListRestrictedAreas200JSONResponse(out), nil
}

func (s *Server) CreateRestrictedArea(ctx context.Context, req CreateRestrictedAreaRequestObject) (CreateRestrictedAreaResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	a, err := s.spatial.CreateRestrictedArea(ctx, tid, strOrEmpty(req.Body.Name), marshalGeom(req.Body.Geom))
	if err != nil {
		return nil, err
	}
	return CreateRestrictedArea200JSONResponse(areaToAPI(a)), nil
}

func (s *Server) UpdateRestrictedArea(ctx context.Context, req UpdateRestrictedAreaRequestObject) (UpdateRestrictedAreaResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	if err := s.spatial.UpdateRestrictedArea(ctx, tid, req.Id, req.Body.Name, marshalGeomPtr(req.Body.Geom)); err != nil {
		return nil, err
	}
	return UpdateRestrictedArea204Response{}, nil
}

func (s *Server) DeleteRestrictedArea(ctx context.Context, req DeleteRestrictedAreaRequestObject) (DeleteRestrictedAreaResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if err := s.spatial.DeleteRestrictedArea(ctx, tid, req.Id); err != nil {
		return nil, err
	}
	return DeleteRestrictedArea204Response{}, nil
}

// ---- mooring fields ----

func (s *Server) ListMooringFields(ctx context.Context, _ ListMooringFieldsRequestObject) (ListMooringFieldsResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	rows, err := s.spatial.ListMooringFields(ctx, tid)
	if err != nil {
		return nil, err
	}
	out := make([]Area, 0, len(rows))
	for _, a := range rows {
		out = append(out, areaToAPI(a))
	}
	return ListMooringFields200JSONResponse(out), nil
}

func (s *Server) CreateMooringField(ctx context.Context, req CreateMooringFieldRequestObject) (CreateMooringFieldResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	a, err := s.spatial.CreateMooringField(ctx, tid, strOrEmpty(req.Body.Name), marshalGeom(req.Body.Geom))
	if err != nil {
		return nil, err
	}
	return CreateMooringField200JSONResponse(areaToAPI(a)), nil
}

func (s *Server) UpdateMooringField(ctx context.Context, req UpdateMooringFieldRequestObject) (UpdateMooringFieldResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	if err := s.spatial.UpdateMooringField(ctx, tid, req.Id, req.Body.Name, marshalGeomPtr(req.Body.Geom)); err != nil {
		return nil, err
	}
	return UpdateMooringField204Response{}, nil
}

func (s *Server) DeleteMooringField(ctx context.Context, req DeleteMooringFieldRequestObject) (DeleteMooringFieldResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if err := s.spatial.DeleteMooringField(ctx, tid, req.Id); err != nil {
		return nil, err
	}
	return DeleteMooringField204Response{}, nil
}

// ---- moorings ----

func (s *Server) ListMoorings(ctx context.Context, _ ListMooringsRequestObject) (ListMooringsResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	rows, err := s.spatial.ListMoorings(ctx, tid)
	if err != nil {
		return nil, err
	}
	out := make([]Mooring, 0, len(rows))
	for _, m := range rows {
		out = append(out, mooringToAPI(m))
	}
	return ListMoorings200JSONResponse(out), nil
}

func (s *Server) CreateMooring(ctx context.Context, req CreateMooringRequestObject) (CreateMooringResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	m, err := s.spatial.CreateMooring(ctx, tid, marshalGeom(req.Body.Geom), f64p(req.Body.ReservedRadiusM), req.Body.Status, req.Body.OwnerUserId, strOrEmpty(req.Body.Label))
	if err != nil {
		return nil, err
	}
	return CreateMooring200JSONResponse(mooringToAPI(m)), nil
}

func (s *Server) UpdateMooring(ctx context.Context, req UpdateMooringRequestObject) (UpdateMooringResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok || req.Body == nil {
		return nil, errNoTenant
	}
	if err := s.spatial.UpdateMooring(ctx, tid, req.Id, marshalGeomPtr(req.Body.Geom), f64p(req.Body.ReservedRadiusM), req.Body.Status, req.Body.OwnerUserId, req.Body.Label); err != nil {
		return nil, err
	}
	return UpdateMooring204Response{}, nil
}

func (s *Server) DeleteMooring(ctx context.Context, req DeleteMooringRequestObject) (DeleteMooringResponseObject, error) {
	tid, ok := adminTenant(ctx)
	if !ok {
		return nil, errNoTenant
	}
	if err := s.spatial.DeleteMooring(ctx, tid, req.Id); err != nil {
		return nil, err
	}
	return DeleteMooring204Response{}, nil
}
