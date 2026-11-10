package api_test

import (
	"context"
	"strings"
	"testing"
)

// TestInventoryLinkPermitTypeE2E: the place panel links a permit type to a place (issue #275).
// A type that sold no place starts to sell places and takes its quantity from them. A type
// with its own area, the mooring type and an unknown type are refused with the reason.
func TestInventoryLinkPermitTypeE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	admin := e.client(t, "ptown")
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	root, units := seedInventory(t, e.superPool, e.tenantID, "Beach storage", 2)

	newType := func(name, gl, mode string, extra ...any) string {
		t.Helper()
		var pt struct {
			ID string `json:"id"`
		}
		body := obj("name", name, "priceCents", 2500, "glCodeId", glCodeID(t, admin, gl), "active", true,
			"billingPeriod", "annual", "spatialMode", mode)
		for i := 0; i+1 < len(extra); i += 2 {
			body[extra[i].(string)] = extra[i+1]
		}
		decode(t, admin.post("/api/v1/admin/permit-types", body), &pt)
		if pt.ID == "" {
			t.Fatalf("create type %s", name)
		}
		return pt.ID
	}
	plain := newType("Beach sticker", "7600-LINK", "none", "capacityMode", "fixed", "capacity", 5)

	type tree struct {
		LinkedTypes []struct {
			NodeId         string `json:"nodeId"`
			PermitTypeId   string `json:"permitTypeId"`
			PermitTypeName string `json:"permitTypeName"`
		} `json:"linkedTypes"`
	}
	link := "/api/v1/admin/inventory/nodes/" + root.String() + "/permit-types"

	// The link: the tree comes back with the type on the node; the type now sells places.
	var got tree
	decode(t, admin.post(link, obj("permitTypeId", plain)), &got)
	if len(got.LinkedTypes) != 1 || got.LinkedTypes[0].NodeId != root.String() || got.LinkedTypes[0].PermitTypeName != "Beach sticker" {
		t.Fatalf("linked types after the link: %+v", got.LinkedTypes)
	}
	var mode, capMode string
	var capacity int
	if err := e.superPool.QueryRow(ctx, `SELECT spatial_mode, capacity_mode, capacity FROM permit_types WHERE id = $1`, plain).Scan(&mode, &capMode, &capacity); err != nil {
		t.Fatalf("read type: %v", err)
	}
	if mode != "inventory" || capMode != "inventory" || capacity != 0 {
		t.Fatalf("type after the link = %s/%s/%d, want inventory/inventory/0", mode, capMode, capacity)
	}
	// The same link again changes nothing. A second node of the same type is a second link.
	decode(t, admin.post(link, obj("permitTypeId", plain)), &got)
	if len(got.LinkedTypes) != 1 {
		t.Fatalf("a repeated link: %+v", got.LinkedTypes)
	}
	decode(t, admin.post("/api/v1/admin/inventory/nodes/"+units[0].String()+"/permit-types", obj("permitTypeId", plain)), &got)
	if len(got.LinkedTypes) != 2 {
		t.Fatalf("a link on a place: %+v", got.LinkedTypes)
	}

	// The change is audited and is in the live feed.
	var audits, feeds int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE tenant_id = $1 AND action = 'inventory.node.link'`, e.tenantID).Scan(&audits); err != nil {
		t.Fatalf("audit: %v", err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND summary LIKE '%started to sell Beach storage with the permit Beach sticker%'`, e.tenantID).Scan(&feeds); err != nil {
		t.Fatalf("feed: %v", err)
	}
	if audits != 3 || feeds < 1 {
		t.Fatalf("audit rows = %d (want 3), feed rows = %d (want 1 or more)", audits, feeds)
	}

	// The refusals say what is wrong.
	refuse := func(typeID, want string) {
		t.Helper()
		var er struct{ Message, Field string }
		decodeStatus(t, admin.post(link, obj("permitTypeId", typeID)), 400, &er)
		if er.Field != "permitTypeId" || !strings.Contains(er.Message, want) {
			t.Fatalf("refusal = %+v, want %q", er, want)
		}
	}
	area := newType("Beach driving", "7601-LINK", "area", "areaGeom", obj("type", "Polygon",
		"coordinates", []any{[]any{[]float64{-70.19, 42.04}, []float64{-70.18, 42.04}, []float64{-70.18, 42.05}, []float64{-70.19, 42.04}}}))
	refuse(area, "has its own area on the map")
	refuse("00000000-0000-0000-0000-00000000dead", "Choose a permit.")
	var mooring string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permit_types WHERE tenant_id = $1 AND spatial_mode = 'mooring'`, e.tenantID).Scan(&mooring); err == nil {
		refuse(mooring, "sells moorings")
	}
	if r := admin.post("/api/v1/admin/inventory/nodes/00000000-0000-0000-0000-00000000dead/permit-types", obj("permitTypeId", plain)); r.StatusCode != 404 {
		t.Fatalf("unknown node: %d, want 404", r.StatusCode)
	}

	// Unlink: the place link goes and the type still sells places through the root. The last
	// link goes: the type sells no place and has no limit. A link that is not there is 404.
	readMode := func() (string, string) {
		t.Helper()
		var m, c string
		if err := e.superPool.QueryRow(ctx, `SELECT spatial_mode, capacity_mode FROM permit_types WHERE id = $1`, plain).Scan(&m, &c); err != nil {
			t.Fatalf("read type: %v", err)
		}
		return m, c
	}
	decode(t, admin.del("/api/v1/admin/inventory/nodes/"+units[0].String()+"/permit-types/"+plain), &got)
	if m, _ := readMode(); len(got.LinkedTypes) != 1 || m != "inventory" {
		t.Fatalf("after the first unlink: %+v, mode %s", got.LinkedTypes, m)
	}
	if r := admin.del("/api/v1/admin/inventory/nodes/" + units[0].String() + "/permit-types/" + plain); r.StatusCode != 404 {
		t.Fatalf("unlink a link that is not there: %d, want 404", r.StatusCode)
	}
	// An unknown node or an unknown permit type is 404 too.
	for _, path := range []string{
		"/api/v1/admin/inventory/nodes/00000000-0000-0000-0000-00000000dead/permit-types/" + plain,
		link + "/00000000-0000-0000-0000-00000000dead",
	} {
		if r := admin.del(path); r.StatusCode != 404 {
			t.Fatalf("unlink %s: %d, want 404", path, r.StatusCode)
		}
	}
	decode(t, admin.del(link+"/"+plain), &got)
	if m, c := readMode(); len(got.LinkedTypes) != 0 || m != "none" || c != "unlimited" {
		t.Fatalf("after the last unlink: %+v, %s/%s, want none/unlimited", got.LinkedTypes, m, c)
	}
	var unlinks int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE tenant_id = $1 AND action = 'inventory.node.unlink'`, e.tenantID).Scan(&unlinks); err != nil || unlinks != 2 {
		t.Fatalf("unlink audit rows = %d (%v), want 2", unlinks, err)
	}
}
