package api_test

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

// The town's rule: every product or service must have a GL code to be active. These tests
// cover each place that enforces it, and that residents never see a GL code.

// refusalOf reads an ErrorResponse and checks the status.
func refusalOf(t *testing.T, r *http.Response, want int) (msg, field string) {
	t.Helper()
	if r.StatusCode != want {
		b, _ := io.ReadAll(r.Body)
		t.Fatalf("want %d, got %d: %s", want, r.StatusCode, b)
	}
	var body struct {
		Message string  `json:"message"`
		Field   *string `json:"field"`
	}
	decode(t, r, &body)
	if body.Field != nil {
		field = *body.Field
	}
	return body.Message, field
}

// inactiveGLCode creates a registry entry and deactivates it (it is not in use yet).
func inactiveGLCode(t *testing.T, admin *client, code string) string {
	t.Helper()
	id := glCodeID(t, admin, code)
	if r := putJSON(admin, "/api/v1/admin/gl-codes/"+id, obj("active", false)); r.StatusCode != 200 {
		t.Fatalf("deactivate %s: %d", code, r.StatusCode)
	}
	return id
}

func TestGLCodeActiveRuleE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	typeBody := func(name, gl string, active bool) map[string]any {
		return obj("name", name, "priceCents", 1000, "glCodeId", gl, "active", active,
			"billingPeriod", "annual", "spatialMode", "none")
	}
	const wantMsg = "Choose a GL code before making this permit type active."

	// --- 1. permit types: an active type needs an active, real GL code ---
	offGL := inactiveGLCode(t, admin, "9500-OFF")
	if msg, field := refusalOf(t, admin.post("/api/v1/admin/permit-types", typeBody("Kayak Rack", offGL, true)), 400); msg != wantMsg || field != "glCodeId" {
		t.Fatalf("active type with an inactive GL code: %q %q", msg, field)
	}
	// The 0061 placeholder, in any case.
	var placeholder string
	if err := e.superPool.QueryRow(ctx,
		`INSERT INTO gl_codes (tenant_id, code) VALUES ($1, 'Unassigned') RETURNING id::text`, e.tenantID).Scan(&placeholder); err != nil {
		t.Fatalf("placeholder: %v", err)
	}
	if msg, field := refusalOf(t, admin.post("/api/v1/admin/permit-types", typeBody("Kayak Rack", placeholder, true)), 400); msg != wantMsg || field != "glCodeId" {
		t.Fatalf("active type with the placeholder: %q %q", msg, field)
	}
	// An inactive draft may keep any existing GL code.
	if r := admin.post("/api/v1/admin/permit-types", typeBody("Draft", offGL, false)); r.StatusCode != 200 {
		t.Fatalf("inactive draft with an inactive GL code: %d", r.StatusCode)
	}
	// A type saved inactive on an active code, whose code then goes inactive: activating it
	// later is refused, because the RESULTING state has an inactive GL code.
	kayakGL := glCodeID(t, admin, "9510-KAYAK")
	var kayak struct {
		ID string `json:"id"`
	}
	r := admin.post("/api/v1/admin/permit-types", typeBody("Kayak Rack", kayakGL, false))
	if r.StatusCode != 200 {
		t.Fatalf("inactive kayak rack: %d", r.StatusCode)
	}
	decode(t, r, &kayak)
	if r := putJSON(admin, "/api/v1/admin/gl-codes/"+kayakGL, obj("active", false)); r.StatusCode != 200 {
		t.Fatalf("deactivate a code only an inactive type uses: %d", r.StatusCode)
	}
	if msg, field := refusalOf(t, putJSON(admin, "/api/v1/admin/permit-types/"+kayak.ID, typeBody("Kayak Rack", kayakGL, true)), 400); msg != wantMsg || field != "glCodeId" {
		t.Fatalf("activate with a stored inactive GL code: %q %q", msg, field)
	}
	var stillInactive bool
	if err := e.superPool.QueryRow(ctx, `SELECT NOT active FROM permit_types WHERE id=$1`, kayak.ID).Scan(&stillInactive); err != nil || !stillInactive {
		t.Fatalf("a refused activation changes nothing: %v %v", stillInactive, err)
	}
	// Once the code is active again (the find-or-create reactivates it), activation works.
	glCodeID(t, admin, "9510-KAYAK")
	if r := putJSON(admin, "/api/v1/admin/permit-types/"+kayak.ID, typeBody("Kayak Rack", kayakGL, true)); r.StatusCode != 200 {
		t.Fatalf("activate with an active GL code: %d", r.StatusCode)
	}
	// Deactivating is always allowed, even onto an inactive code.
	if r := putJSON(admin, "/api/v1/admin/permit-types/"+kayak.ID, typeBody("Kayak Rack", offGL, false)); r.StatusCode != 200 {
		t.Fatalf("deactivate onto an inactive code: %d", r.StatusCode)
	}
	if r := putJSON(admin, "/api/v1/admin/permit-types/"+kayak.ID, typeBody("Kayak Rack", kayakGL, true)); r.StatusCode != 200 {
		t.Fatalf("reactivate: %d", r.StatusCode)
	}

	// The built-in mooring type follows the same rule.
	var types []struct {
		ID          string `json:"id"`
		SpatialMode string `json:"spatialMode"`
	}
	decode(t, admin.get("/api/v1/admin/permit-types"), &types)
	mooringID := ""
	for _, p := range types {
		if p.SpatialMode == "mooring" {
			mooringID = p.ID
		}
	}
	if mooringID == "" {
		t.Fatal("no built-in mooring type")
	}
	if _, field := refusalOf(t, putJSON(admin, "/api/v1/admin/permit-types/"+mooringID, obj(
		"name", "Mooring permit", "priceCents", 0, "glCodeId", offGL, "active", true,
		"billingPeriod", "seasonal", "spatialMode", "mooring", "requiresVessel", true)), 400); field != "glCodeId" {
		t.Fatalf("mooring type onto an inactive code: field %q", field)
	}

	// --- 2. GL codes: deactivating a code an active type uses is refused, naming it ---
	if msg, field := refusalOf(t, putJSON(admin, "/api/v1/admin/gl-codes/"+kayakGL, obj("active", false)), 409); msg != "Used by Kayak Rack. Give it another GL code first." || field != "active" {
		t.Fatalf("deactivate a code an active type uses: %q %q", msg, field)
	}
	// A rename of a code in use is still fine.
	if r := putJSON(admin, "/api/v1/admin/gl-codes/"+kayakGL, obj("description", "Kayak racks")); r.StatusCode != 200 {
		t.Fatalf("describe a code in use: %d", r.StatusCode)
	}

	// --- 3. the fee GL code ---
	feeGL := glCodeID(t, admin, "9530-FEE")
	settings := func(mode string, gl string, capCents any) map[string]any {
		return obj("convenienceFeeMode", mode, "convenienceFeePercentBp", 290, "convenienceFeeFixedCents", 30,
			"convenienceFeeGlCodeId", gl, "contributionCapCents", capCents)
	}
	// Saving with an inactive fee GL code when one is required → 400.
	if _, field := refusalOf(t, putJSON(admin, "/api/v1/admin/finance-settings", settings("pass_through", offGL, nil)), 400); field != "convenienceFeeGlCodeId" {
		t.Fatalf("pass_through with an inactive fee GL code: field %q", field)
	}
	if r := putJSON(admin, "/api/v1/admin/finance-settings", settings("pass_through", feeGL, nil)); r.StatusCode != 200 {
		t.Fatalf("pass_through with an active fee GL code: %d", r.StatusCode)
	}
	feeMsg := "Used as the processing-fee GL code. Choose another fee GL code first."
	if msg, field := refusalOf(t, putJSON(admin, "/api/v1/admin/gl-codes/"+feeGL, obj("active", false)), 409); msg != feeMsg || field != "active" {
		t.Fatalf("deactivate the pass_through fee code: %q %q", msg, field)
	}
	// absorb with a cap: the payer may still pay a fee.
	if r := putJSON(admin, "/api/v1/admin/finance-settings", settings("absorb", feeGL, 1000)); r.StatusCode != 200 {
		t.Fatalf("absorb with a cap: %d", r.StatusCode)
	}
	if msg, _ := refusalOf(t, putJSON(admin, "/api/v1/admin/gl-codes/"+feeGL, obj("active", false)), 409); msg != feeMsg {
		t.Fatalf("deactivate the capped-absorb fee code: %q", msg)
	}
	// absorb with no cap: the payer never pays a fee, so the code may go.
	if r := putJSON(admin, "/api/v1/admin/finance-settings", settings("absorb", feeGL, nil)); r.StatusCode != 200 {
		t.Fatalf("absorb with no cap: %d", r.StatusCode)
	}
	if r := putJSON(admin, "/api/v1/admin/gl-codes/"+feeGL, obj("active", false)); r.StatusCode != 200 {
		t.Fatalf("deactivate the fee code under full absorb: %d", r.StatusCode)
	}

	// --- 4. manual invoice lines ---
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	boater.post("/api/v1/auth/register", obj("email", "glrule@x.test", "password", "supersecret12"))
	var holderID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email='glrule@x.test'`).Scan(&holderID); err != nil {
		t.Fatalf("holder id: %v", err)
	}
	msg, field := refusalOf(t, admin.post("/api/v1/admin/invoices", obj(
		"holderUserId", holderID, "sendEmail", false,
		"lines", []any{
			obj("description", "Cleat", "amountCents", 500, "glCodeId", kayakGL),
			obj("description", "Rope", "amountCents", 300, "glCodeId", offGL),
		},
	)), 400)
	if field != "lines[1].glCodeId" || !strings.Contains(msg, "not an active GL code") {
		t.Fatalf("manual line with an inactive GL code: %q %q", msg, field)
	}
	var charges int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM charges WHERE holder_user_id=$1`, holderID).Scan(&charges); err != nil || charges != 0 {
		t.Fatalf("a refused invoice writes nothing: %d %v", charges, err)
	}
}

// TestResidentReadsHideGLCodeE2E: a GL code is internal. The holder's reads never carry
// it; the same records read by an admin do.
func TestResidentReadsHideGLCodeE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", "nogl@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	completeProfile(t, holder)

	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dinghy dock", "priceCents", 5000, "glCodeId", glCodeID(t, admin, "7700-DINGHY"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)
	var app struct{ Id string }
	decode(t, holder.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
	if r := admin.post("/api/v1/admin/applications/"+app.Id+"/grant", obj("permitNumber", "DD-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	raw := func(c *client, path string) string {
		t.Helper()
		r := c.get(path)
		b, _ := io.ReadAll(r.Body)
		r.Body.Close()
		if r.StatusCode != 200 {
			t.Fatalf("GET %s: %d %s", path, r.StatusCode, b)
		}
		return string(b)
	}

	var mine struct {
		Invoices []struct {
			ID string `json:"id"`
		} `json:"invoices"`
	}
	body := raw(holder, "/api/v1/invoices/mine")
	if strings.Contains(body, "glCode") || !strings.Contains(body, "Dinghy dock") {
		t.Fatalf("holder /invoices/mine must carry the lines without glCode: %s", body)
	}
	decode(t, holder.get("/api/v1/invoices/mine"), &mine)
	if len(mine.Invoices) != 1 {
		t.Fatalf("holder invoices: %d", len(mine.Invoices))
	}
	invPath := "/api/v1/invoices/" + mine.Invoices[0].ID
	for _, path := range []string{"/api/v1/charges/mine", invPath, "/api/v1/permits/view/DD-1"} {
		if b := raw(holder, path); strings.Contains(b, "glCode") || !strings.Contains(b, "amountCents") {
			t.Fatalf("holder %s must carry charges without glCode: %s", path, b)
		}
	}
	for _, path := range []string{"/api/v1/admin/charges", invPath, "/api/v1/permits/view/DD-1"} {
		if b := raw(admin, path); !strings.Contains(b, `"glCode":"7700-DINGHY"`) {
			t.Fatalf("admin %s must carry the GL code: %s", path, b)
		}
	}
}
