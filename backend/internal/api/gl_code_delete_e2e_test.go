package api_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// TestDeleteGLCodeE2E: a GL code that nothing uses can be deleted (and the deletion is
// audited); a code that a permit type, the fee setting or a past charge uses is refused
// with a message that says what uses it. The list reports the usage so the page can tell.
func TestDeleteGLCodeE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type glResp struct {
		Id              string `json:"id"`
		Code            string `json:"code"`
		PermitTypeCount int    `json:"permitTypeCount"`
		UsedByFee       bool   `json:"usedByFee"`
		ChargeCount     int    `json:"chargeCount"`
	}
	listed := func(code string) (glResp, bool) {
		var list []glResp
		decode(t, admin.get("/api/v1/admin/gl-codes"), &list)
		for _, g := range list {
			if g.Code == code {
				return g, true
			}
		}
		return glResp{}, false
	}
	refusal := func(id string) string {
		r := deleteReq(admin, "/api/v1/admin/gl-codes/"+id)
		if r.StatusCode != 409 {
			t.Fatalf("delete of a code in use: want 409, got %d", r.StatusCode)
		}
		var body struct {
			Message string `json:"message"`
		}
		decode(t, r, &body)
		return body.Message
	}

	// --- an unused code: listed with no usage, deleted, gone, audited ---
	unused := glCodeID(t, admin, "9100-UNUSED")
	if g, ok := listed("9100-UNUSED"); !ok || g.PermitTypeCount != 0 || g.UsedByFee || g.ChargeCount != 0 {
		t.Fatalf("unused code usage: %+v %v", g, ok)
	}
	if r := deleteReq(admin, "/api/v1/admin/gl-codes/"+unused); r.StatusCode != 204 {
		t.Fatalf("delete unused: want 204, got %d", r.StatusCode)
	}
	if _, ok := listed("9100-UNUSED"); ok {
		t.Fatal("deleted code is still listed")
	}
	var audits int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM admin_audit_log WHERE action='gl_code.delete' AND detail->>'code'='9100-UNUSED' AND actor_email=$1`,
		e.adminEmail).Scan(&audits); err != nil || audits != 1 {
		t.Fatalf("the deletion is audited: %d %v", audits, err)
	}
	if r := deleteReq(admin, "/api/v1/admin/gl-codes/"+unused); r.StatusCode != 404 {
		t.Fatalf("delete again: want 404, got %d", r.StatusCode)
	}

	// --- used by a permit type ---
	ptGL := glCodeID(t, admin, "9200-PT")
	if r := admin.post("/api/v1/admin/permit-types", obj(
		"name", "GL delete type", "priceCents", 100, "glCodeId", ptGL, "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
	)); r.StatusCode != 200 {
		t.Fatalf("create permit type: %d", r.StatusCode)
	}
	if g, _ := listed("9200-PT"); g.PermitTypeCount != 1 {
		t.Fatalf("permit type usage: %+v", g)
	}
	if m := refusal(ptGL); !strings.Contains(m, "1 permit type") || !strings.Contains(m, "Deactivate") {
		t.Fatalf("permit type refusal: %q", m)
	}

	// --- used by the processing fee setting ---
	feeGL := glCodeID(t, admin, "9300-FEE")
	if c := putJSON(admin, "/api/v1/admin/finance-settings", obj(
		"convenienceFeeMode", "pass_through", "convenienceFeePercentBp", 290, "convenienceFeeFixedCents", 30,
		"convenienceFeeGlCodeId", feeGL,
	)).StatusCode; c != 200 {
		t.Fatalf("save fee settings: %d", c)
	}
	if g, _ := listed("9300-FEE"); !g.UsedByFee {
		t.Fatalf("fee usage: %+v", g)
	}
	if m := refusal(feeGL); !strings.Contains(m, "processing fee") {
		t.Fatalf("fee refusal: %q", m)
	}

	// --- used only by a past charge (a manual invoice line keeps the code text) ---
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	boater.post("/api/v1/auth/register", obj("email", "gldel@x.test", "password", "supersecret12"))
	var holderID string
	e.giveRecord(t, "gldel@x.test")
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email='gldel@x.test'`).Scan(&holderID); err != nil {
		t.Fatalf("holder id: %v", err)
	}
	chargeGL := glCodeID(t, admin, "9400-CHARGE")
	if r := admin.post("/api/v1/admin/invoices", obj(
		"holderUserId", holderID, "sendEmail", false,
		"lines", []any{obj("description", "Cleat", "amountCents", 500, "glCodeId", chargeGL)},
	)); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("manual invoice: %d", r.StatusCode)
	}
	if g, _ := listed("9400-CHARGE"); g.ChargeCount != 1 || g.PermitTypeCount != 0 {
		t.Fatalf("charge usage: %+v", g)
	}
	if m := refusal(chargeGL); !strings.Contains(m, "1 charge") {
		t.Fatalf("charge refusal: %q", m)
	}

	// --- unknown id → 404; non-admin → 403 ---
	if r := deleteReq(admin, "/api/v1/admin/gl-codes/"+uuid.NewString()); r.StatusCode != 404 {
		t.Fatalf("unknown id: want 404, got %d", r.StatusCode)
	}
	if r := deleteReq(boater, "/api/v1/admin/gl-codes/"+ptGL); r.StatusCode != 403 {
		t.Fatalf("non-admin delete: want 403, got %d", r.StatusCode)
	}
}
