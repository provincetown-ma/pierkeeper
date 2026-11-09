package api_test

import (
	"bytes"
	"context"
	"github.com/google/uuid"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"testing"
)

func putPhotoDraft(c *client, path, contentType string, data []byte, csrf bool) *http.Response {
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="draft.png"`)
	header.Set("Content-Type", contentType)
	part, _ := form.CreatePart(header)
	_, _ = part.Write(data)
	_ = form.Close()
	req, _ := http.NewRequest(http.MethodPut, c.base+path, &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	if csrf {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	response, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	return response
}

func TestVesselPhotoDraftsE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const host = "ptown"
	admin := e.client(t, host)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatal("login", r.StatusCode)
	}
	owner := e.client(t, host)
	owner.ensureCSRF()
	const email = "photo-draft-owner@example.test"
	if r := owner.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatal("register", r.StatusCode)
	}
	completeProfile(t, owner)
	var types []struct{ Id, Slug string }
	decode(t, owner.get("/api/v1/vessel-types"), &types)
	var typ string
	for _, v := range types {
		if v.Slug == "kayak" {
			typ = v.Id
		}
	}
	var vessel struct{ Id string }
	decode(t, owner.post("/api/v1/vessels", obj("vesselTypeId", typ, "name", "Private attachment", "lengthFt", 12, "commercial", false)), &vessel)
	var member, permitType string
	e.giveRecord(t, email)
	if err := e.superPool.QueryRow(ctx, "SELECT id::text FROM users WHERE tenant_id=$1 AND email=$2", e.tenantID, email).Scan(&member); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, "SELECT id::text FROM permit_types WHERE tenant_id=$1 AND spatial_mode='mooring' LIMIT 1", e.tenantID).Scan(&permitType); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, "INSERT INTO permit_applications(tenant_id,user_id,permit_type_id,application_number,vessel_id,status) VALUES($1,$2,$3,987,$4,'submitted')", e.tenantID, member, permitType, vessel.Id); err != nil {
		t.Fatal(err)
	}
	id := uuid.NewString()
	path := "/api/v1/vessels/" + vessel.Id + "/photo-drafts/" + id
	data := pngBytes(t, 8, 8)
	if r := putPhotoDraft(owner, path, "image/png", data, false); r.StatusCode != 403 {
		t.Fatal("CSRF not required", r.StatusCode)
	}
	if r := putPhotoDraft(owner, path, "image/png", []byte("bad image"), true); r.StatusCode != 415 {
		t.Fatal("invalid bytes", r.StatusCode)
	}
	var draft struct{ Id, Status, ExpiresAt string }
	r := putPhotoDraft(owner, path, "image/png", data, true)
	if r.StatusCode != 201 {
		t.Fatal("stage", r.StatusCode)
	}
	decode(t, r, &draft)
	if draft.Id != id || draft.Status != "ready" || draft.ExpiresAt == "" {
		t.Fatalf("draft response=%+v", draft)
	}
	var photos []photoJSON
	decode(t, owner.get("/api/v1/vessels/"+vessel.Id+"/photos"), &photos)
	if len(photos) != 0 {
		t.Fatal("stage published photo")
	}
	var thread convThreadJSON
	decode(t, owner.get("/api/v1/vessels/"+vessel.Id+"/messages"), &thread)
	if len(thread.Messages) != 0 {
		t.Fatal("stage sent a message")
	}
	if r := owner.get("/api/v1/vessels/" + vessel.Id + "/photos/" + id + "/image"); r.StatusCode != 404 {
		t.Fatal("draft exposed an image route", r.StatusCode)
	}
	if r := admin.get("/api/v1/admin/vessels/" + vessel.Id + "/photo-drafts/" + id); r.StatusCode != 404 {
		t.Fatal("staff read owner's draft", r.StatusCode)
	}
	if r := deleteReq(admin, "/api/v1/admin/vessels/"+vessel.Id+"/photo-drafts/"+id); r.StatusCode != 204 {
		t.Fatal("opaque foreign discard", r.StatusCode)
	}
	if r := owner.get(path); r.StatusCode != 200 {
		t.Fatal("foreign discard changed draft", r.StatusCode)
	}
	var message convMsgJSON
	r = owner.post("/api/v1/vessels/"+vessel.Id+"/messages", obj("body", "See this photo", "photoDraftIds", []string{id}))
	if r.StatusCode != 201 {
		t.Fatal("send", r.StatusCode)
	}
	decode(t, r, &message)
	if len(message.Photos) != 1 {
		t.Fatal("message missing promoted photo")
	}
	if r := deleteReq(owner, path); r.StatusCode != 204 {
		t.Fatal("late cleanup", r.StatusCode)
	}
	if r := owner.get("/api/v1/vessels/" + vessel.Id + "/photos/" + message.Photos[0].Id + "/image"); r.StatusCode != 200 {
		t.Fatal("late cleanup deleted published bytes", r.StatusCode)
	}
	staffID := uuid.NewString()
	staffPath := "/api/v1/admin/vessels/" + vessel.Id + "/photo-drafts/" + staffID
	if r := putPhotoDraft(admin, staffPath, "image/png", data, true); r.StatusCode != 201 {
		t.Fatal("staff draft", r.StatusCode)
	}
	if r := owner.get("/api/v1/vessels/" + vessel.Id + "/photo-drafts/" + staffID); r.StatusCode != 404 {
		t.Fatal("owner read staff draft", r.StatusCode)
	}
	r = admin.post("/api/v1/admin/vessels/"+vessel.Id+"/messages", obj("body", "Staff draft", "photoDraftIds", []string{staffID}, "notifyEmail", false))
	if r.StatusCode != 201 {
		t.Fatal("staff send", r.StatusCode)
	}
	decode(t, r, &message)
	if len(message.Photos) != 1 || !message.Photos[0].SharedWithOwner {
		t.Fatal("staff draft not shared on send")
	}
}
