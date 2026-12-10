package api_test

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"testing"

	"github.com/google/uuid"
)

type invPhotoResp struct {
	Id          string `json:"id"`
	NodeId      string `json:"nodeId"`
	Scope       string `json:"scope"`
	Caption     string `json:"caption"`
	ContentType string `json:"contentType"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
}

func TestInventoryPhotosE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	rootID, units := seedInventory(t, e.superPool, e.tenantID, "North Pier", 2)
	// Give the root a slug so public /inventory/by-slug/{slug} works, and link a permit type for /available.
	var permitTypeID uuid.UUID
	if err := e.superPool.QueryRow(ctx,
		`SELECT id FROM permit_types WHERE tenant_id = $1 LIMIT 1`, e.tenantID,
	).Scan(&permitTypeID); err != nil {
		t.Fatalf("select permit type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`UPDATE inventory_nodes SET slug = 'north-pier' WHERE id = $1`, rootID,
	); err != nil {
		t.Fatalf("set root slug: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`UPDATE permit_types SET spatial_mode = 'inventory', active = true WHERE id = $1`, permitTypeID,
	); err != nil {
		t.Fatalf("update permit type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx,
		`INSERT INTO permit_type_inventory (tenant_id, permit_type_id, node_id) VALUES ($1, $2, $3)`,
		e.tenantID, permitTypeID, rootID,
	); err != nil {
		t.Fatalf("link permit type: %v", err)
	}

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	anon := e.client(t, ptown)
	anon.ensureCSRF()

	jpg := testJPEG(t, 40, 30)

	// 1. Upload 12 photos to the group to prove there is no 10-photo cap.
	var uploadedIDs []string
	for i := 1; i <= 12; i++ {
		resp := uploadPhoto(admin, "/api/v1/admin/inventory/nodes/"+rootID.String()+"/photos", "image/jpeg", jpg, map[string]string{
			"scope":   "group",
			"caption": fmt.Sprintf("Pier view %d", i),
		})
		var p invPhotoResp
		decodeStatus(t, resp, http.StatusCreated, &p)
		if p.NodeId != rootID.String() || p.Scope != "group" || p.Width != 40 || p.Height != 30 {
			t.Fatalf("unexpected uploaded photo %d: %+v", i, p)
		}
		uploadedIDs = append(uploadedIDs, p.Id)
	}

	// 2. Upload a photo to a unit without explicit scope (defaults to "both").
	resp := uploadPhoto(admin, "/api/v1/admin/inventory/nodes/"+units[0].String()+"/photos", "image/jpeg", jpg, map[string]string{
		"caption": "Slip 1",
	})
	var unitPhoto invPhotoResp
	decodeStatus(t, resp, http.StatusCreated, &unitPhoto)
	if unitPhoto.Scope != "both" {
		t.Fatalf("default scope = %q, want both", unitPhoto.Scope)
	}

	// 3. Public list endpoint returns all 12 photos for the group.
	var list []invPhotoResp
	decodeStatus(t, anon.get("/api/v1/inventory/nodes/"+rootID.String()+"/photos"), http.StatusOK, &list)
	if len(list) != 12 {
		t.Fatalf("list len = %d, want 12", len(list))
	}

	// 4. Image bytes endpoint serves both thumb and full.
	for _, size := range []string{"thumb", "full"} {
		imgResp := anon.get("/api/v1/inventory/photos/" + uploadedIDs[0] + "/image?size=" + size)
		body, _ := io.ReadAll(imgResp.Body)
		imgResp.Body.Close()
		if imgResp.StatusCode != http.StatusOK {
			t.Fatalf("get image size=%s status=%d", size, imgResp.StatusCode)
		}
		if len(body) == 0 {
			t.Fatalf("empty image body for size=%s", size)
		}
	}

	// 5. Admin tree and public /inventory/available and /inventory/by-slug/{slug} hydrate photos onto nodes.
	var adminTree struct {
		Root struct {
			Photos []invPhotoResp `json:"photos"`
		} `json:"root"`
		Nodes []struct {
			Id     string         `json:"id"`
			Photos []invPhotoResp `json:"photos"`
		} `json:"nodes"`
	}
	decodeStatus(t, admin.get("/api/v1/admin/inventory/"+rootID.String()), http.StatusOK, &adminTree)
	if len(adminTree.Root.Photos) != 12 {
		t.Fatalf("admin tree root photos = %d, want 12", len(adminTree.Root.Photos))
	}

	var avail []struct {
		Slug  string `json:"slug"`
		Nodes []struct {
			Id     string         `json:"id"`
			Photos []invPhotoResp `json:"photos"`
		} `json:"nodes"`
	}
	decodeStatus(t, anon.get("/api/v1/inventory/available"), http.StatusOK, &avail)
	if len(avail) == 0 {
		t.Fatalf("expected available inventory")
	}
	var foundRootPhotos, foundUnitPhotos int
	for _, a := range avail {
		for _, n := range a.Nodes {
			if n.Id == rootID.String() {
				foundRootPhotos = len(n.Photos)
			}
			if n.Id == units[0].String() {
				foundUnitPhotos = len(n.Photos)
			}
		}
	}
	if foundRootPhotos != 12 || foundUnitPhotos != 1 {
		t.Fatalf("available photos root=%d unit=%d, want 12 and 1", foundRootPhotos, foundUnitPhotos)
	}

	var bySlug struct {
		Nodes []struct {
			Id     string         `json:"id"`
			Photos []invPhotoResp `json:"photos"`
		} `json:"nodes"`
	}
	decodeStatus(t, anon.get("/api/v1/inventory/by-slug/north-pier"), http.StatusOK, &bySlug)
	var bySlugRootPhotos int
	for _, n := range bySlug.Nodes {
		if n.Id == rootID.String() {
			bySlugRootPhotos = len(n.Photos)
		}
	}
	if bySlugRootPhotos != 12 {
		t.Fatalf("by-slug root photos = %d, want 12", bySlugRootPhotos)
	}

	// 6. PATCH updates scope and caption.
	var patched invPhotoResp
	decodeStatus(t, admin.patch("/api/v1/admin/inventory/photos/"+unitPhoto.Id, obj("scope", "unit", "caption", "Updated slip")), http.StatusOK, &patched)
	if patched.Scope != "unit" || patched.Caption != "Updated slip" {
		t.Fatalf("patched = %+v", patched)
	}

	// 7. DELETE soft-deletes photo, preserves blobs, hides public reads, and exposes admin archive + restore.
	var attStorageKey, attThumbKey string
	if err := e.superPool.QueryRow(ctx, `SELECT storage_key, thumb_storage_key FROM attachments WHERE id = $1`, unitPhoto.Id).Scan(&attStorageKey, &attThumbKey); err != nil {
		t.Fatalf("select attachment keys: %v", err)
	}
	if r := admin.del("/api/v1/admin/inventory/photos/" + unitPhoto.Id); r.StatusCode != http.StatusNoContent {
		t.Fatalf("delete photo status = %d, want 204", r.StatusCode)
	}
	var attRemovedAt *string
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at::text FROM attachments WHERE id = $1`, unitPhoto.Id).Scan(&attRemovedAt); err != nil || attRemovedAt == nil {
		t.Fatalf("attachments.removed_at must be set: %v %v", attRemovedAt, err)
	}
	for _, k := range []string{attStorageKey, attThumbKey} {
		rc, err := e.blob.Get(ctx, k)
		if err != nil {
			t.Fatalf("soft-deleted attachment blob %s must be preserved: %v", k, err)
		}
		_ = rc.Close()
	}
	if r := anon.get("/api/v1/inventory/photos/" + unitPhoto.Id + "/image?size=thumb"); r.StatusCode != http.StatusNotFound {
		t.Fatalf("deleted photo image status = %d, want 404", r.StatusCode)
	}
	if r := admin.patch("/api/v1/admin/inventory/photos/"+unitPhoto.Id, obj("caption", "Should fail")); r.StatusCode != http.StatusNotFound {
		t.Fatalf("patch removed attachment status = %d, want 404", r.StatusCode)
	}
	var unitList []invPhotoResp
	decodeStatus(t, anon.get("/api/v1/inventory/nodes/"+units[0].String()+"/photos"), http.StatusOK, &unitList)
	if len(unitList) != 0 {
		t.Fatalf("public active list must hide removed attachment, got %+v", unitList)
	}
	// Admin archive lists the removed attachment and serves its archived thumbnail.
	var archUnit []struct {
		invPhotoResp
		RemovedAt *string `json:"removedAt"`
	}
	decodeStatus(t, admin.get("/api/v1/admin/inventory/nodes/"+units[0].String()+"/photos?archived=true"), http.StatusOK, &archUnit)
	if len(archUnit) != 1 || archUnit[0].Id != unitPhoto.Id || archUnit[0].RemovedAt == nil {
		t.Fatalf("archived unit photos = %+v, want [%s]", archUnit, unitPhoto.Id)
	}
	if r := admin.get("/api/v1/admin/inventory/photos/" + unitPhoto.Id + "/image?size=thumb&archived=true"); r.StatusCode != http.StatusOK {
		t.Fatalf("admin archived attachment image status = %d, want 200", r.StatusCode)
	}
	if r := anon.get("/api/v1/admin/inventory/photos/" + unitPhoto.Id + "/image?size=thumb&archived=true"); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anon on admin archived attachment image status = %d, want 401", r.StatusCode)
	}
	// Restore brings it back cleanly and writes audit + Logbook entries.
	var restoredUnit invPhotoResp
	decodeStatus(t, admin.post("/api/v1/admin/inventory/photos/"+unitPhoto.Id+"/restore", nil), http.StatusOK, &restoredUnit)
	if restoredUnit.Id != unitPhoto.Id {
		t.Fatalf("restored attachment = %+v", restoredUnit)
	}
	if r := anon.get("/api/v1/inventory/photos/" + unitPhoto.Id + "/image?size=thumb"); r.StatusCode != http.StatusOK {
		t.Fatalf("restored public image status = %d, want 200", r.StatusCode)
	}
	if r := admin.post("/api/v1/admin/inventory/photos/"+unitPhoto.Id+"/restore", nil); r.StatusCode != http.StatusNotFound {
		t.Fatalf("restoring active attachment status = %d, want 404", r.StatusCode)
	}
	var attFeedN int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id = $1 AND kind = 'setup.inventory' AND detail->>'photoId' = $2`, e.tenantID, unitPhoto.Id).Scan(&attFeedN); err != nil || attFeedN != 2 {
		t.Fatalf("inventory attachment feed entries = %d, want 2 (err=%v)", attFeedN, err)
	}

	// 8. Error branches and access control.
	if r := uploadPhoto(anon, "/api/v1/admin/inventory/nodes/"+rootID.String()+"/photos", "image/jpeg", jpg, nil); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anon upload status = %d, want 401", r.StatusCode)
	}
	if r := uploadPhoto(admin, "/api/v1/admin/inventory/nodes/"+rootID.String()+"/photos", "image/jpeg", jpg, map[string]string{"scope": "invalid"}); r.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid scope status = %d, want 400", r.StatusCode)
	}
	if r := uploadPhoto(admin, "/api/v1/admin/inventory/nodes/"+rootID.String()+"/photos", "text/plain", []byte("not an image"), map[string]string{"scope": "group"}); r.StatusCode != http.StatusBadRequest {
		t.Fatalf("non-image upload status = %d, want 400", r.StatusCode)
	}
	if r := uploadPhoto(admin, "/api/v1/admin/inventory/nodes/"+uuid.New().String()+"/photos", "image/jpeg", jpg, map[string]string{"scope": "group"}); r.StatusCode != http.StatusNotFound {
		t.Fatalf("missing node upload status = %d, want 404", r.StatusCode)
	}
	if r := anon.get("/api/v1/inventory/nodes/" + uuid.New().String() + "/photos"); r.StatusCode != http.StatusNotFound {
		t.Fatalf("missing node list status = %d, want 404", r.StatusCode)
	}
	if r := admin.patch("/api/v1/admin/inventory/photos/"+uploadedIDs[0], obj("scope", "bad")); r.StatusCode != http.StatusBadRequest {
		t.Fatalf("patch invalid scope status = %d, want 400", r.StatusCode)
	}
	if r := admin.patch("/api/v1/admin/inventory/photos/"+uuid.New().String(), obj("caption", "none")); r.StatusCode != http.StatusNotFound {
		t.Fatalf("patch missing photo status = %d, want 404", r.StatusCode)
	}
	if r := admin.del("/api/v1/admin/inventory/photos/" + uuid.New().String()); r.StatusCode != http.StatusNotFound {
		t.Fatalf("delete missing photo status = %d, want 404", r.StatusCode)
	}
	if r := anon.get("/api/v1/inventory/photos/not-a-uuid/image"); r.StatusCode != http.StatusNotFound && r.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid photo id status = %d", r.StatusCode)
	}
	if r := anon.get("/api/v1/inventory/photos/" + uploadedIDs[0] + "/image"); r.StatusCode != http.StatusOK {
		t.Fatalf("default size status = %d, want 200", r.StatusCode)
	}
	if r := uploadPhoto(admin, "/api/v1/admin/inventory/nodes/not-a-uuid/photos", "image/jpeg", jpg, map[string]string{"scope": "group"}); r.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid node id upload status = %d, want 400", r.StatusCode)
	}

	// 9. Cross-tenant isolation: wellfleet cannot see or mutate ptown photos.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO tenants (slug, name) VALUES ('wellfleet', 'Wellfleet')`); err != nil {
		t.Fatalf("insert wellfleet: %v", err)
	}
	other := e.client(t, "wellfleet")
	if r := other.get("/api/v1/inventory/photos/" + uploadedIDs[0] + "/image?size=thumb"); r.StatusCode != http.StatusNotFound {
		t.Fatalf("cross-tenant image status = %d, want 404", r.StatusCode)
	}
	_ = json.NewDecoder
}
