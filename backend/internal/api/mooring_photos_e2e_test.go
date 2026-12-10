package api_test

import (
	"bytes"
	"context"
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/spatial"
)

func TestMooringPhotosSoftDeleteE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "ptown"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	// Register a permit holder and an unlinked resident.
	const holderEmail = "mholder@ptown.test"
	holder := e.client(t, ptown)
	holder.ensureCSRF()
	if r := holder.post("/api/v1/auth/register", obj("email", holderEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register holder: %d", r.StatusCode)
	}
	e.giveRecord(t, holderEmail)
	var holderUserID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT id FROM users WHERE email = $1 AND tenant_id = $2`, holderEmail, e.tenantID).Scan(&holderUserID); err != nil {
		t.Fatal(err)
	}

	outsider := e.client(t, ptown)
	outsider.ensureCSRF()
	if r := outsider.post("/api/v1/auth/register", obj("email", "outsider@ptown.test", "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register outsider: %d", r.StatusCode)
	}

	m1, err := e.spatial.CreateMooring(ctx, e.tenantID, `{"type":"Point","coordinates":[-70.181,42.051]}`, nil, "assigned", &holderUserID, "MP-1", spatial.MooringFieldsInput{})
	if err != nil {
		t.Fatalf("CreateMooring: %v", err)
	}
	var ptID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT id FROM permit_types WHERE tenant_id = $1 AND spatial_mode = 'mooring' LIMIT 1`, e.tenantID).Scan(&ptID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `INSERT INTO permits (tenant_id, permit_type_id, holder_user_id, mooring_id, permit_number, status)
		VALUES ($1, $2, $3, $4, 'MP-PERMIT-1', 'active')`, e.tenantID, ptID, holderUserID, m1.ID); err != nil {
		t.Fatal(err)
	}

	var bossIdentID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT identity_id FROM users WHERE id = $1`, e.ownerID).Scan(&bossIdentID); err != nil {
		t.Fatal(err)
	}
	bossActor := &auth.Identity{
		IdentityID:   bossIdentID,
		Email:        e.adminEmail,
		DisplayName:  "Boss Admin",
		TenantID:     e.tenantID,
		MembershipID: e.ownerID,
		Role:         "admin",
	}

	const key = "moorings/mp1/shackle.jpg"
	const thumbKey = "moorings/mp1/shackle.thumb.jpg"
	if err := e.blob.Put(ctx, key, bytes.NewReader([]byte("img")), 3); err != nil {
		t.Fatal(err)
	}
	if err := e.blob.Put(ctx, thumbKey, bytes.NewReader([]byte("thm")), 3); err != nil {
		t.Fatal(err)
	}
	photo, err := e.spatial.AddMooringPhoto(ctx, e.tenantID, m1.ID, bossActor, spatial.AddMooringPhotoInput{
		Kind:            spatial.MooringPhotoKindHardware,
		StorageKey:      key,
		ThumbStorageKey: thumbKey,
		ContentType:     "image/jpeg",
		SizeBytes:       3,
		Width:           100,
		Height:          100,
		Caption:         "Bottom chain",
	})
	if err != nil {
		t.Fatalf("AddMooringPhoto: %v", err)
	}

	type mpJSON struct {
		Id        string  `json:"id"`
		Caption   string  `json:"caption"`
		RemovedAt *string `json:"removedAt"`
	}

	adminListPath := "/api/v1/admin/moorings/" + m1.ID.String() + "/photos"
	holderListPath := "/api/v1/moorings/" + m1.ID.String() + "/photos"

	// Active reads: admin and current holder see the photo; outsider/anon are refused.
	var list []mpJSON
	decodeStatus(t, admin.get(adminListPath), http.StatusOK, &list)
	if len(list) != 1 || list[0].Id != photo.ID.String() {
		t.Fatalf("admin active mooring photos = %+v", list)
	}
	decodeStatus(t, holder.get(holderListPath), http.StatusOK, &list)
	if len(list) != 1 || list[0].Id != photo.ID.String() {
		t.Fatalf("holder active mooring photos = %+v", list)
	}
	if r := outsider.get(holderListPath); r.StatusCode != http.StatusForbidden {
		t.Fatalf("non-holder mooring photos = %d, want 403", r.StatusCode)
	}
	if r := holder.get(adminListPath); r.StatusCode != http.StatusForbidden {
		t.Fatalf("resident on admin mooring photos = %d, want 403", r.StatusCode)
	}
	if r := e.anon(t, ptown).get(holderListPath); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anon mooring photos = %d, want 401", r.StatusCode)
	}

	// Soft-delete preserves blobs and sets removed_at.
	if r := admin.del(adminListPath + "/" + photo.ID.String()); r.StatusCode != http.StatusNoContent {
		t.Fatalf("delete mooring photo = %d, want 204", r.StatusCode)
	}
	var removedAt *string
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at::text FROM mooring_photos WHERE id = $1`, photo.ID).Scan(&removedAt); err != nil || removedAt == nil {
		t.Fatalf("mooring_photos.removed_at must be set: %v %v", removedAt, err)
	}
	for _, k := range []string{key, thumbKey} {
		rc, err := e.blob.Get(ctx, k)
		if err != nil {
			t.Fatalf("mooring photo blob %s must be preserved: %v", k, err)
		}
		_ = rc.Close()
	}

	// Active lists for admin and holder hide the removed photo; admin archive lists it.
	decodeStatus(t, admin.get(adminListPath), http.StatusOK, &list)
	if len(list) != 0 {
		t.Fatalf("admin active after delete = %+v", list)
	}
	decodeStatus(t, holder.get(holderListPath), http.StatusOK, &list)
	if len(list) != 0 {
		t.Fatalf("holder active after delete = %+v", list)
	}
	decodeStatus(t, admin.get(adminListPath+"?archived=true"), http.StatusOK, &list)
	if len(list) != 1 || list[0].Id != photo.ID.String() || list[0].RemovedAt == nil {
		t.Fatalf("admin archived mooring photos = %+v", list)
	}

	// Cross-tenant isolation: another town cannot see or restore m1's archived photo.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO tenants (slug, name) VALUES ('glou', 'Gloucester')`); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `INSERT INTO users (tenant_id, identity_id, email, role, status)
		SELECT id, $1, $2, 'admin', 'active' FROM tenants WHERE slug = 'glou'`, bossIdentID, e.adminEmail); err != nil {
		t.Fatal(err)
	}
	glouAdmin := e.client(t, "glou")
	glouAdmin.ensureCSRF()
	if r := glouAdmin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("gloucester login: %d", r.StatusCode)
	}
	if r := glouAdmin.get(adminListPath + "?archived=true"); r.StatusCode != http.StatusNotFound {
		t.Fatalf("cross-tenant archived mooring photos = %d, want 404", r.StatusCode)
	}
	if r := glouAdmin.post(adminListPath+"/"+photo.ID.String()+"/restore", nil); r.StatusCode != http.StatusNotFound {
		t.Fatalf("cross-tenant restore mooring photo = %d, want 404", r.StatusCode)
	}

	// Resident cannot restore.
	if r := holder.post(adminListPath+"/"+photo.ID.String()+"/restore", nil); r.StatusCode != http.StatusForbidden {
		t.Fatalf("holder restore mooring photo = %d, want 403", r.StatusCode)
	}

	// Admin restores the photo cleanly; holder sees it again; second restore returns 404.
	var restored mpJSON
	decodeStatus(t, admin.post(adminListPath+"/"+photo.ID.String()+"/restore", nil), http.StatusOK, &restored)
	if restored.Id != photo.ID.String() || restored.RemovedAt != nil {
		t.Fatalf("restored mooring photo = %+v", restored)
	}
	decodeStatus(t, holder.get(holderListPath), http.StatusOK, &list)
	if len(list) != 1 || list[0].Id != photo.ID.String() {
		t.Fatalf("holder active after restore = %+v", list)
	}
	if r := admin.post(adminListPath+"/"+photo.ID.String()+"/restore", nil); r.StatusCode != http.StatusNotFound {
		t.Fatalf("restoring active mooring photo = %d, want 404", r.StatusCode)
	}

	var remCount, resCount int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id=$1 AND mooring_id=$2 AND kind='mooring.photo_removed'`, e.tenantID, m1.ID).Scan(&remCount); err != nil || remCount != 1 {
		t.Fatalf("mooring.photo_removed count = %d, want 1 (err=%v)", remCount, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE tenant_id=$1 AND mooring_id=$2 AND kind='mooring.photo_restored'`, e.tenantID, m1.ID).Scan(&resCount); err != nil || resCount != 1 {
		t.Fatalf("mooring.photo_restored count = %d, want 1 (err=%v)", resCount, err)
	}
}
