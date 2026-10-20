package api_test

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"strings"
	"testing"
)

// uploadPhoto POSTs a multipart photo to path (an owner or an admin photo route).
func uploadPhoto(c *client, path, contentType string, data []byte, fields map[string]string) *http.Response {
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		_ = mw.WriteField(k, v)
	}
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", `form-data; name="file"; filename="boat.jpg"`)
	h.Set("Content-Type", contentType)
	fw, _ := mw.CreatePart(h)
	_, _ = fw.Write(data)
	_ = mw.Close()
	req, _ := http.NewRequest(http.MethodPost, c.base+path, &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("upload: %v", err)
	}
	return resp
}

func testJPEG(t *testing.T, w, h int) []byte {
	t.Helper()
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			im.Set(x, y, color.RGBA{uint8(x), uint8(y), 90, 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, im, nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

type photoJSON struct {
	Id               string  `json:"id"`
	Source           string  `json:"source"`
	SharedWithOwner  bool    `json:"sharedWithOwner"`
	Caption          string  `json:"caption"`
	Width            int     `json:"width"`
	Height           int     `json:"height"`
	IsHero           bool    `json:"isHero"`
	MunicipalityName *string `json:"municipalityName"`
	UploadedByName   *string `json:"uploadedByName"`
}

// TestVesselPhotosE2E is the spec's walk-through: the owner's photos and profile photo, the
// harbormaster's shared and private photos, the second municipality, and the removed vessel.
func TestVesselPhotosE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const ptown = "provincetown.localhost"
	const glou = "gloucester.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	type withID struct {
		Id   string `json:"id"`
		Slug string `json:"slug"`
	}
	var types []withID
	decode(t, admin.get("/api/v1/vessel-types"), &types)
	var kayakID string
	for _, vt := range types {
		if vt.Slug == "kayak" {
			kayakID = vt.Id
		}
	}
	if kayakID == "" {
		t.Fatalf("kayak vessel type not seeded: %+v", types)
	}

	// The boater registers, completes the profile and adds a vessel.
	const boaterEmail = "photos@ptown.test"
	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", boaterEmail, "password", "supersecret12")); r.StatusCode != 200 {
		t.Fatalf("register boater: %d", r.StatusCode)
	}
	completeProfile(t, boater)
	var kayakV withID
	r := boater.post("/api/v1/vessels", obj("vesselTypeId", kayakID, "name", "Lil Yak", "lengthFt", 12, "commercial", false))
	if r.StatusCode != 200 {
		t.Fatalf("create kayak: %d", r.StatusCode)
	}
	decode(t, r, &kayakV)
	var boaterID string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM users WHERE email=$1 AND tenant_id=$2`, boaterEmail, e.tenantID).Scan(&boaterID); err != nil {
		t.Fatal(err)
	}

	ownerPhotos := "/api/v1/vessels/" + kayakV.Id + "/photos"
	adminPhotos := "/api/v1/admin/vessels/" + kayakV.Id + "/photos"
	big := testJPEG(t, 1600, 900)

	// 1. The owner uploads a photo: 201, oriented size, a 480-wide JPEG thumbnail, an ETag.
	var p1 photoJSON
	r = uploadPhoto(boater, ownerPhotos, "image/jpeg", big, map[string]string{"caption": "At the dock"})
	if r.StatusCode != 201 {
		t.Fatalf("owner upload: %d", r.StatusCode)
	}
	decode(t, r, &p1)
	if p1.Source != "owner" || p1.Width != 1600 || p1.Height != 900 || p1.Caption != "At the dock" || p1.IsHero || !p1.SharedWithOwner {
		t.Fatalf("photo: %+v", p1)
	}
	tr := boater.get(ownerPhotos + "/" + p1.Id + "/image?size=thumb")
	if tr.StatusCode != 200 || tr.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("thumb: %d %s", tr.StatusCode, tr.Header.Get("Content-Type"))
	}
	cfg, _, err := image.DecodeConfig(tr.Body)
	if err != nil || cfg.Width != 480 || cfg.Height != 270 {
		t.Fatalf("thumb size: %+v %v", cfg, err)
	}
	etag := tr.Header.Get("ETag")
	if etag == "" || tr.Header.Get("Cache-Control") != "private, no-cache" {
		t.Fatalf("thumb headers: etag=%q cc=%q", etag, tr.Header.Get("Cache-Control"))
	}
	req, _ := http.NewRequest(http.MethodGet, boater.base+ownerPhotos+"/"+p1.Id+"/image?size=thumb", nil)
	req.Header.Set("If-None-Match", etag)
	if resp, err := boater.http.Do(req); err != nil || resp.StatusCode != 304 {
		t.Fatalf("conditional GET: %v %d", err, resp.StatusCode)
	}
	fr := boater.get(ownerPhotos + "/" + p1.Id + "/image")
	if fr.StatusCode != 200 || fr.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("full: %d", fr.StatusCode)
	}

	// 2. Limits: 25 MB → 413, HEIC → 415, a caption over 300 → 400 with the field; a PNG works.
	if r := uploadPhoto(boater, ownerPhotos, "image/jpeg", make([]byte, 25<<20), nil); r.StatusCode != 413 {
		t.Fatalf("25 MB: %d", r.StatusCode)
	}
	if r := uploadPhoto(boater, ownerPhotos, "image/heic", big, nil); r.StatusCode != 415 {
		t.Fatalf("heic: %d", r.StatusCode)
	}
	r = uploadPhoto(boater, ownerPhotos, "image/jpeg", big, map[string]string{"caption": strings.Repeat("x", 301)})
	if r.StatusCode != 400 {
		t.Fatalf("long caption: %d", r.StatusCode)
	}
	var refusal struct {
		Message string  `json:"message"`
		Field   *string `json:"field"`
	}
	decode(t, r, &refusal)
	if refusal.Field == nil || *refusal.Field != "caption" || refusal.Message == "" {
		t.Fatalf("long caption refusal: %+v", refusal)
	}
	var pngP photoJSON
	var pb bytes.Buffer
	_ = png.Encode(&pb, image.NewRGBA(image.Rect(0, 0, 30, 60)))
	r = uploadPhoto(boater, ownerPhotos, "image/png", pb.Bytes(), nil)
	if r.StatusCode != 201 {
		t.Fatalf("png upload: %d", r.StatusCode)
	}
	decode(t, r, &pngP)
	if pngP.Width != 30 || pngP.Height != 60 {
		t.Fatalf("png: %+v", pngP)
	}

	// 3. Caption, profile photo, list, the vessel's heroPhotoId.
	r = boater.patch(ownerPhotos+"/"+p1.Id, obj("caption", "Spring launch"))
	if r.StatusCode != 200 {
		t.Fatalf("caption: %d", r.StatusCode)
	}
	decode(t, r, &p1)
	if p1.Caption != "Spring launch" {
		t.Fatalf("caption echo: %+v", p1)
	}
	if r := boater.put("/api/v1/vessels/"+kayakV.Id+"/hero", obj("photoId", p1.Id)); r.StatusCode != 204 {
		t.Fatalf("hero: %d", r.StatusCode)
	}
	var mine []photoJSON
	decode(t, boater.get(ownerPhotos), &mine)
	if len(mine) != 2 {
		t.Fatalf("list: %+v", mine)
	}
	for _, p := range mine {
		if p.IsHero != (p.Id == p1.Id) {
			t.Fatalf("isHero: %+v", p)
		}
	}
	var v struct {
		HeroPhotoId *string `json:"heroPhotoId"`
	}
	decode(t, boater.get("/api/v1/vessels/"+kayakV.Id), &v)
	if v.HeroPhotoId == nil || *v.HeroPhotoId != p1.Id {
		t.Fatalf("vessel heroPhotoId: %v", v.HeroPhotoId)
	}

	// 4. The harbormaster cannot reach the vessel before a usage-link (404).
	if r := admin.get("/api/v1/admin/vessels/" + kayakV.Id); r.StatusCode != 404 {
		t.Fatalf("admin before link: %d", r.StatusCode)
	}
	if r := admin.get(adminPhotos); r.StatusCode != 404 {
		t.Fatalf("admin photos before link: %d", r.StatusCode)
	}
	var mooringType string
	if err := e.superPool.QueryRow(ctx, `SELECT id::text FROM permit_types WHERE tenant_id=$1 AND spatial_mode='mooring'`, e.tenantID).Scan(&mooringType); err != nil {
		t.Fatalf("resolve mooring permit type: %v", err)
	}
	if _, err := e.superPool.Exec(ctx, `INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, application_number, vessel_id, status)
		 VALUES ($1, $2, $3, 901, $4, 'submitted')`, e.tenantID, boaterID, mooringType, kayakV.Id); err != nil {
		t.Fatalf("seed usage-link application: %v", err)
	}
	var av struct {
		OwnerMemberId *string `json:"ownerMemberId"`
		HeroPhotoId   *string `json:"heroPhotoId"`
		RemovedAt     *string `json:"removedAt"`
		Insurance     *struct {
			Id string `json:"id"`
		} `json:"insurance"`
	}
	decode(t, admin.get("/api/v1/admin/vessels/"+kayakV.Id), &av)
	if av.OwnerMemberId == nil || *av.OwnerMemberId != boaterID || av.HeroPhotoId == nil || *av.HeroPhotoId != p1.Id || av.RemovedAt != nil || av.Insurance != nil {
		t.Fatalf("admin vessel: %+v", av)
	}

	// 5. The harbormaster adds a private and a shared photo; audit + feed rows.
	var priv, shared photoJSON
	r = uploadPhoto(admin, adminPhotos, "image/jpeg", big, map[string]string{"caption": "Hull damage, port side", "shared": "false"})
	if r.StatusCode != 201 {
		t.Fatalf("admin private upload: %d", r.StatusCode)
	}
	decode(t, r, &priv)
	r = uploadPhoto(admin, adminPhotos, "image/jpeg", big, map[string]string{"caption": "Tackle before the storm"})
	if r.StatusCode != 201 {
		t.Fatalf("admin shared upload: %d", r.StatusCode)
	}
	decode(t, r, &shared)
	if priv.Source != "harbormaster" || priv.SharedWithOwner || !shared.SharedWithOwner || priv.UploadedByName == nil || priv.MunicipalityName == nil {
		t.Fatalf("admin photos: %+v %+v", priv, shared)
	}
	var audits int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='vessel.photo.add' AND tenant_id=$1 AND target_user_id=$2`, e.tenantID, boaterID).Scan(&audits); err != nil || audits != 2 {
		t.Fatalf("audit rows: %d %v", audits, err)
	}
	var feedN int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='vessel.photo_added' AND actor_kind='staff' AND vessel_id=$1 AND link=$2`, kayakV.Id, "/admin/vessels/"+kayakV.Id).Scan(&feedN); err != nil || feedN != 2 {
		t.Fatalf("staff feed rows: %d %v", feedN, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='vessel.photo_added' AND actor_kind='resident' AND vessel_id=$1`, kayakV.Id).Scan(&feedN); err != nil || feedN != 2 {
		t.Fatalf("resident feed rows: %d %v", feedN, err)
	}
	var adminList []photoJSON
	decode(t, admin.get(adminPhotos), &adminList)
	if len(adminList) != 4 {
		t.Fatalf("admin list: %d", len(adminList))
	}
	// 5b. The SHARED photo is a system entry in the vessel's conversation (unread for the
	//     owner); the private one writes nothing. No announcement and no broadcast.sent row.
	type inboxMsg struct {
		Id string `json:"id"`
	}
	systemEntries := func() []string {
		t.Helper()
		rows, err := e.superPool.Query(ctx, `SELECT m.body FROM vessel_messages m JOIN vessel_threads th ON th.id = m.thread_id
			WHERE th.vessel_id=$1 AND m.author_role='system' ORDER BY m.created_at`, kayakV.Id)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var b string
			if err := rows.Scan(&b); err != nil {
				t.Fatal(err)
			}
			out = append(out, b)
		}
		return out
	}
	if got := systemEntries(); len(got) != 1 || got[0] != "The harbormaster shared 1 photo." {
		t.Fatalf("system entries after the admin photos: %v", got)
	}
	var linked int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM vessel_message_photos WHERE photo_id=$1`, shared.Id).Scan(&linked); err != nil || linked != 1 {
		t.Fatalf("the shared photo must be linked to the system entry: %d %v", linked, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM vessel_message_photos WHERE photo_id=$1`, priv.Id).Scan(&linked); err != nil || linked != 0 {
		t.Fatalf("a private photo must not be in the conversation: %d %v", linked, err)
	}
	var inbox []inboxMsg
	decode(t, boater.get("/api/v1/me/messages"), &inbox)
	if len(inbox) != 0 {
		t.Fatalf("a photo is no longer an announcement: %+v", inbox)
	}
	// The system entry also emails the owner: the photo inline (CID), "View the photos".
	var sharedMail []string
	for _, m := range e.mail.to(boaterEmail) {
		if strings.Contains(m.Subject, "shared a photo of Lil Yak") {
			if len(m.Inline) != 1 || m.Inline[0].ContentID != "p1" || m.Inline[0].ContentType != "image/jpeg" || len(m.Inline[0].Data) == 0 {
				t.Fatalf("photos_shared inline: %+v", m.Inline)
			}
			if !strings.Contains(m.HTMLBody, `src="cid:p1"`) || !strings.Contains(m.HTMLBody, "/account/vessels/"+kayakV.Id) {
				t.Fatalf("photos_shared html: %s", m.HTMLBody)
			}
			sharedMail = append(sharedMail, m.Subject)
		}
	}
	if len(sharedMail) != 1 || sharedMail[0] != "Provincetown harbormaster shared a photo of Lil Yak" {
		t.Fatalf("photos_shared emails: %v", sharedMail)
	}
	var vesselMails int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM email_messages WHERE kind='vessel_message' AND recipient_user_id=$1`, boaterID).Scan(&vesselMails); err != nil || vesselMails != 1 {
		t.Fatalf("photos_shared email recorded: %d %v", vesselMails, err)
	}
	var bell bellJSON
	decode(t, boater.get("/api/v1/me/action-items"), &bell)
	for _, it := range bell.Items {
		if it.Kind == "announcement" {
			t.Fatalf("no announcement for a photo: %+v", bell)
		}
	}
	if title, ok := bell.find("vessel_message", "/account/vessels/"+kayakV.Id); !ok || title != "New message about Lil Yak (1 photo)" {
		t.Fatalf("the shared photo is a vessel_message bell item: %+v", bell)
	}
	var sentRows int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='broadcast.sent' AND tenant_id=$1`, e.tenantID).Scan(&sentRows); err != nil || sentRows != 0 {
		t.Fatalf("a shared photo writes no broadcast.sent row: %d %v", sentRows, err)
	}
	for _, p := range adminList {
		if p.Source == "owner" && p.UploadedByName != nil {
			t.Fatalf("an owner photo has no uploader name: %+v", p)
		}
		if p.IsHero != (p.Id == p1.Id) {
			t.Fatalf("admin isHero: %+v", p)
		}
	}

	// 6. The owner sees only the shared one, with the municipality, and cannot touch it.
	decode(t, boater.get(ownerPhotos), &mine)
	if len(mine) != 3 {
		t.Fatalf("owner list after admin photos: %d", len(mine))
	}
	for _, p := range mine {
		if p.Id == priv.Id {
			t.Fatal("the private photo leaked to the owner")
		}
		if p.Id == shared.Id && (p.MunicipalityName == nil || p.UploadedByName != nil) {
			t.Fatalf("shared photo for the owner: %+v", p)
		}
	}
	if r := boater.get(ownerPhotos + "/" + priv.Id + "/image"); r.StatusCode != 404 {
		t.Fatalf("private image to owner: %d", r.StatusCode)
	}
	if r := boater.get(ownerPhotos + "/" + shared.Id + "/image?size=thumb"); r.StatusCode != 200 {
		t.Fatalf("shared image to owner: %d", r.StatusCode)
	}
	if r := boater.patch(ownerPhotos+"/"+shared.Id, obj("caption", "mine now")); r.StatusCode != 403 {
		t.Fatalf("owner captions admin photo: %d", r.StatusCode)
	}
	if r := boater.del(ownerPhotos + "/" + shared.Id); r.StatusCode != 403 {
		t.Fatalf("owner deletes admin photo: %d", r.StatusCode)
	}
	if r := boater.put("/api/v1/vessels/"+kayakV.Id+"/hero", obj("photoId", priv.Id)); r.StatusCode != 400 {
		t.Fatalf("hero = private photo: %d", r.StatusCode)
	}
	if r := boater.put("/api/v1/vessels/"+kayakV.Id+"/hero", obj("photoId", shared.Id)); r.StatusCode != 204 {
		t.Fatalf("hero = shared photo: %d", r.StatusCode)
	}

	// 7. The harbormaster cannot change the owner's photo; unsharing hides it at once.
	if r := admin.patch(adminPhotos+"/"+p1.Id, obj("caption", "no")); r.StatusCode != 403 {
		t.Fatalf("admin captions owner photo: %d", r.StatusCode)
	}
	r = admin.patch(adminPhotos+"/"+shared.Id, obj("sharedWithOwner", false))
	if r.StatusCode != 200 {
		t.Fatalf("unshare: %d", r.StatusCode)
	}
	decode(t, r, &shared)
	if shared.SharedWithOwner || shared.UploadedByName == nil {
		t.Fatalf("unshare echo: %+v", shared)
	}
	req2, _ := http.NewRequest(http.MethodGet, boater.base+ownerPhotos+"/"+shared.Id+"/image?size=thumb", nil)
	req2.Header.Set("If-None-Match", `"`+shared.Id+`-thumb"`)
	if resp, err := boater.http.Do(req2); err != nil || resp.StatusCode != 404 {
		t.Fatalf("unshared conditional GET must be 404, got %v %d", err, resp.StatusCode)
	}
	if r := admin.patch(adminPhotos+"/"+shared.Id, obj("sharedWithOwner", true)); r.StatusCode != 200 {
		t.Fatalf("share again: %d", r.StatusCode)
	}
	if r := admin.patch(adminPhotos+"/"+shared.Id, obj("caption", "Tackle, before the storm")); r.StatusCode != 200 {
		t.Fatalf("recaption: %d", r.StatusCode)
	}
	if r := admin.patch(adminPhotos+"/"+priv.Id, obj("caption", "Hull damage, port side, 2026")); r.StatusCode != 200 {
		t.Fatalf("recaption private: %d", r.StatusCode)
	}
	// The unshare wrote nothing; the share again is a second system entry; caption changes
	// write nothing.
	if got := systemEntries(); len(got) != 2 {
		t.Fatalf("system entries after share + caption: %v", got)
	}
	decode(t, boater.get("/api/v1/me/messages"), &inbox)
	if len(inbox) != 0 {
		t.Fatalf("no announcement after share + caption: %+v", inbox)
	}
	var sharedRows int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='vessel.photo_shared' AND vessel_id=$1`, kayakV.Id).Scan(&sharedRows); err != nil || sharedRows != 2 {
		t.Fatalf("photo_shared rows: %d %v", sharedRows, err)
	}

	// 8. A second municipality's harbormaster sees the owner's photos and none of ptown's.
	var gtid string
	if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('glou','Gloucester') RETURNING id::text`).Scan(&gtid); err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `INSERT INTO tenant_domains (tenant_id,hostname,is_primary) VALUES ($1,$2,true)`, gtid, glou); err != nil {
		t.Fatal(err)
	}
	// The same boss identity is an admin at Gloucester; the boater is a member there too.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO users (tenant_id,identity_id,email,role,status)
		SELECT $1, identity_id, email, 'admin', 'active' FROM users WHERE id=$2`, gtid, e.ownerID); err != nil {
		t.Fatal(err)
	}
	var glouBoater, glouType string
	if err := e.superPool.QueryRow(ctx, `INSERT INTO users (tenant_id,identity_id,email,role,status)
		SELECT $1, identity_id, email, 'user', 'active' FROM users WHERE id=$2 RETURNING id::text`, gtid, boaterID).Scan(&glouBoater); err != nil {
		t.Fatal(err)
	}
	if err := e.superPool.QueryRow(ctx, `WITH g AS (
		   INSERT INTO gl_codes (tenant_id, code) VALUES ($1,'5000') RETURNING id
		 )
		 INSERT INTO permit_types (tenant_id,name,slug,description,price_cents,gl_code_id,active,billing_period,spatial_mode)
		 SELECT $1,'Gloucester permit','glou-permit','',0,g.id,'t','annual','none' FROM g RETURNING id::text`, gtid).Scan(&glouType); err != nil {
		t.Fatal(err)
	}
	glouAdmin := e.client(t, glou)
	glouAdmin.ensureCSRF()
	if r := glouAdmin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("login at gloucester: %d", r.StatusCode)
	}
	if r := glouAdmin.get("/api/v1/admin/vessels/" + kayakV.Id); r.StatusCode != 404 {
		t.Fatalf("gloucester before its own link: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, application_number, vessel_id, status)
		 VALUES ($1, $2, $3, 1, $4, 'submitted')`, gtid, glouBoater, glouType, kayakV.Id); err != nil {
		t.Fatal(err)
	}
	var glouList []photoJSON
	decode(t, glouAdmin.get(adminPhotos), &glouList)
	if len(glouList) != 2 {
		t.Fatalf("gloucester sees only the owner's photos: %+v", glouList)
	}
	for _, p := range glouList {
		if p.Source != "owner" {
			t.Fatalf("ptown's photo leaked to gloucester: %+v", p)
		}
	}
	if r := glouAdmin.get(adminPhotos + "/" + shared.Id + "/image?size=thumb"); r.StatusCode != 404 {
		t.Fatalf("ptown's shared photo image at gloucester: %d", r.StatusCode)
	}
	if r := glouAdmin.patch(adminPhotos+"/"+shared.Id, obj("caption", "ours")); r.StatusCode != 404 {
		t.Fatalf("gloucester edits ptown's photo: %d", r.StatusCode)
	}

	// 8b. The 50-per-source limit, without 50 uploads: pad the owner's count with rows.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO vessel_photos (vessel_id, source, storage_key, thumb_storage_key, content_type, size_bytes, width, height)
		SELECT $1, 'owner', 'pad-'||g, 'pad-'||g||'.t', 'image/jpeg', 1, 1, 1 FROM generate_series(1, 48) g`, kayakV.Id); err != nil {
		t.Fatal(err)
	}
	if r := uploadPhoto(boater, ownerPhotos, "image/jpeg", big, nil); r.StatusCode != 400 {
		t.Fatalf("51st photo: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `DELETE FROM vessel_photos WHERE storage_key LIKE 'pad-%'`); err != nil {
		t.Fatal(err)
	}

	// 8c. The owner deletes the profile photo: the pointer clears; the PNG stays.
	if r := boater.put("/api/v1/vessels/"+kayakV.Id+"/hero", obj("photoId", p1.Id)); r.StatusCode != 204 {
		t.Fatalf("hero back to p1: %d", r.StatusCode)
	}
	if r := boater.del(ownerPhotos + "/" + p1.Id); r.StatusCode != 204 {
		t.Fatalf("delete p1: %d", r.StatusCode)
	}
	v.HeroPhotoId = nil // a null is omitted from the JSON, so reset before the decode
	decode(t, boater.get("/api/v1/vessels/"+kayakV.Id), &v)
	if v.HeroPhotoId != nil {
		t.Fatalf("hero must clear when its photo is deleted: %v", *v.HeroPhotoId)
	}
	if r := boater.get(ownerPhotos + "/" + p1.Id + "/image"); r.StatusCode != 404 {
		t.Fatalf("deleted image: %d", r.StatusCode)
	}

	// 9. The owner removes the vessel: 404 for the owner, refused on apply, still there for
	//    the harbormaster.
	if r := boater.del("/api/v1/vessels/" + kayakV.Id); r.StatusCode != 204 {
		t.Fatalf("remove: %d", r.StatusCode)
	}
	if r := boater.get(ownerPhotos); r.StatusCode != 404 {
		t.Fatalf("owner photos after remove: %d", r.StatusCode)
	}
	if r := boater.get(ownerPhotos + "/" + pngP.Id + "/image"); r.StatusCode != 404 {
		t.Fatalf("owner image after remove: %d", r.StatusCode)
	}
	r = boater.post("/api/v1/applications", obj(
		"kind", "point", "point", obj("type", "Point", "coordinates", []any{-70.178, 42.046}),
		"vessel", obj("name", "Lil Yak", "type", "kayak", "loaFt", 12.0),
		"vesselId", kayakV.Id,
	))
	if r.StatusCode < 400 || r.StatusCode >= 500 {
		t.Fatalf("apply with a removed vessel: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/admin/vessels/"+kayakV.Id), &av)
	if av.RemovedAt == nil {
		t.Fatal("admin must see removedAt")
	}
	if r := admin.get(adminPhotos + "/" + priv.Id + "/image?size=thumb"); r.StatusCode != 200 {
		t.Fatalf("admin image after remove: %d", r.StatusCode)
	}
	var all []struct {
		Id        string  `json:"id"`
		RemovedAt *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/vessels"), &all)
	found := false
	for _, x := range all {
		if x.Id == kayakV.Id {
			found = x.RemovedAt != nil
		}
	}
	if !found {
		t.Fatalf("the removed vessel must be listed with removedAt: %+v", all)
	}
	if r := admin.del(adminPhotos + "/" + priv.Id); r.StatusCode != 204 {
		t.Fatalf("admin deletes its photo: %d", r.StatusCode)
	}
	if r := admin.del(adminPhotos + "/" + shared.Id); r.StatusCode != 204 {
		t.Fatalf("admin deletes its shared photo: %d", r.StatusCode)
	}
	// A removed photo writes no entry; the system entries stay (their photo links go).
	if got := systemEntries(); len(got) != 2 {
		t.Fatalf("system entries after the deletes: %v", got)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM vessel_message_photos WHERE photo_id=$1`, shared.Id).Scan(&linked); err != nil || linked != 0 {
		t.Fatalf("a deleted photo leaves the conversation: %d %v", linked, err)
	}
	decode(t, boater.get("/api/v1/me/messages"), &inbox)
	if len(inbox) != 0 {
		t.Fatalf("no announcement after the deletes: %+v", inbox)
	}
	var removedRows int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='vessel.photo_removed' AND vessel_id=$1`, kayakV.Id).Scan(&removedRows); err != nil || removedRows != 3 {
		t.Fatalf("photo_removed rows (one resident, two staff): %d %v", removedRows, err)
	}

	// 10. A resident on the admin routes → 403; unauthenticated → 401.
	if r := boater.get(adminPhotos); r.StatusCode != 403 {
		t.Fatalf("resident on admin photos: %d", r.StatusCode)
	}
	if r := uploadPhoto(boater, adminPhotos, "image/jpeg", big, nil); r.StatusCode != 403 {
		t.Fatalf("resident uploads as admin: %d", r.StatusCode)
	}
	anon := e.anon(t, ptown)
	if r := anon.get(ownerPhotos); r.StatusCode != 401 {
		t.Fatalf("anonymous owner photos: %d", r.StatusCode)
	}
	if r := anon.get(ownerPhotos + "/" + pngP.Id + "/image"); r.StatusCode != 401 {
		t.Fatalf("anonymous image: %d", r.StatusCode)
	}
}
