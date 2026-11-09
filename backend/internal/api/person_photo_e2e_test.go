package api_test

import (
	"image"
	"net/http"
	"testing"
)

// TestPersonPhotoE2E: a person sets, replaces and removes their profile photo; /auth/me and the
// admin's user read carry photoUpdatedAt; the harbormaster reads a member's photo and not a
// stranger's; the feed records it.
func TestPersonPhotoE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "face@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	e.giveRecord(t, "face@ptown.test")
	type me struct {
		Id             string  `json:"id"`
		PhotoUpdatedAt *string `json:"photoUpdatedAt"`
	}
	var m me
	decode(t, boater.get("/api/v1/auth/me"), &m)
	if m.PhotoUpdatedAt != nil {
		t.Fatalf("a new account has no photo: %+v", m)
	}
	if r := boater.get("/api/v1/me/photo/image"); r.StatusCode != 404 {
		t.Fatalf("no photo yet: %d", r.StatusCode)
	}

	// 1. Set it: 200 with the stamp; /auth/me carries it; the image streams with an ETag.
	big := testJPEG(t, 900, 1200)
	r := uploadPhoto(boater, "/api/v1/me/photo", "image/jpeg", big, nil)
	if r.StatusCode != 200 {
		t.Fatalf("set photo: %d", r.StatusCode)
	}
	var set struct {
		PhotoUpdatedAt string `json:"photoUpdatedAt"`
	}
	decode(t, r, &set)
	if set.PhotoUpdatedAt == "" {
		t.Fatal("photoUpdatedAt missing")
	}
	decode(t, boater.get("/api/v1/auth/me"), &m)
	if m.PhotoUpdatedAt == nil {
		t.Fatal("/auth/me must carry photoUpdatedAt")
	}
	tr := boater.get("/api/v1/me/photo/image?size=thumb")
	if tr.StatusCode != 200 || tr.Header.Get("Content-Type") != "image/jpeg" || tr.Header.Get("ETag") == "" {
		t.Fatalf("thumb: %d %s etag=%q", tr.StatusCode, tr.Header.Get("Content-Type"), tr.Header.Get("ETag"))
	}
	cfg, _, err := image.DecodeConfig(tr.Body)
	if err != nil || cfg.Height != 480 || cfg.Width != 360 {
		t.Fatalf("thumb size: %+v %v", cfg, err)
	}
	etag := tr.Header.Get("ETag")
	req, _ := http.NewRequest(http.MethodGet, boater.base+"/api/v1/me/photo/image?size=thumb", nil)
	req.Header.Set("If-None-Match", etag)
	if resp, err := boater.http.Do(req); err != nil || resp.StatusCode != 304 {
		t.Fatalf("conditional: %v %d", err, resp.StatusCode)
	}
	if r := boater.get("/api/v1/me/photo/image"); r.StatusCode != 200 || r.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("full: %d", r.StatusCode)
	}

	// 2. Limits.
	if r := uploadPhoto(boater, "/api/v1/me/photo", "image/heic", big, nil); r.StatusCode != 415 {
		t.Fatalf("heic: %d", r.StatusCode)
	}
	if r := uploadPhoto(boater, "/api/v1/me/photo", "image/jpeg", make([]byte, 25<<20), nil); r.StatusCode != 413 {
		t.Fatalf("25 MB: %d", r.StatusCode)
	}

	// 3. Replace it: the ETag changes (a new stamp), the old one no longer matches.
	if r := uploadPhoto(boater, "/api/v1/me/photo", "image/png", pngBytes(t, 50, 50), nil); r.StatusCode != 200 {
		t.Fatalf("replace: %d", r.StatusCode)
	}
	req2, _ := http.NewRequest(http.MethodGet, boater.base+"/api/v1/me/photo/image", nil)
	req2.Header.Set("If-None-Match", etag)
	if resp, err := boater.http.Do(req2); err != nil || resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("after replace: %v %d %s", err, resp.StatusCode, resp.Header.Get("Content-Type"))
	}

	// 4. The harbormaster reads a member's photo; a stranger's id is 404; the admin user read
	//    carries photoUpdatedAt.
	var members []struct {
		Id             string  `json:"id"`
		Email          string  `json:"email"`
		PhotoUpdatedAt *string `json:"photoUpdatedAt"`
	}
	decode(t, admin.get("/api/v1/admin/users?role=user"), &members)
	var memberID string
	for _, u := range members {
		if u.Email == "face@ptown.test" {
			memberID = u.Id
			if u.PhotoUpdatedAt == nil {
				t.Fatal("the directory must carry photoUpdatedAt")
			}
		}
	}
	if memberID == "" {
		t.Fatalf("member not listed: %+v", members)
	}
	if r := admin.get("/api/v1/admin/users/" + memberID + "/photo/image?size=thumb"); r.StatusCode != 200 {
		t.Fatalf("admin member photo: %d", r.StatusCode)
	}
	if r := admin.get("/api/v1/admin/users/00000000-0000-0000-0000-000000000000/photo/image"); r.StatusCode != 404 {
		t.Fatalf("admin unknown member: %d", r.StatusCode)
	}
	if r := boater.get("/api/v1/admin/users/" + memberID + "/photo/image"); r.StatusCode != 403 {
		t.Fatalf("resident on the admin route: %d", r.StatusCode)
	}

	// 5. Remove it.
	if r := boater.del("/api/v1/me/photo"); r.StatusCode != 204 {
		t.Fatalf("remove: %d", r.StatusCode)
	}
	if r := boater.del("/api/v1/me/photo"); r.StatusCode != 404 {
		t.Fatalf("remove again: %d", r.StatusCode)
	}
	m.PhotoUpdatedAt = nil
	decode(t, boater.get("/api/v1/auth/me"), &m)
	if m.PhotoUpdatedAt != nil {
		t.Fatal("photoUpdatedAt must clear")
	}
	if r := boater.get("/api/v1/me/photo/image"); r.StatusCode != 404 {
		t.Fatalf("image after remove: %d", r.StatusCode)
	}
	var n int
	if err := e.superPool.QueryRow(t.Context(), `SELECT count(*) FROM activity_feed WHERE kind='person.photo_updated'`).Scan(&n); err != nil || n != 3 {
		t.Fatalf("feed rows (set, replace, remove): %d %v", n, err)
	}
	if r := e.anon(t, ptown).get("/api/v1/me/photo/image"); r.StatusCode != 401 {
		t.Fatalf("anonymous: %d", r.StatusCode)
	}
}
