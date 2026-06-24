package api_test

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"testing"
)

// uploadDoc POSTs a multipart document with a chosen content-type (the allowlist key) + filename.
func uploadDoc(c *client, contentType, filename string, data []byte, fields map[string]string) *http.Response {
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		_ = mw.WriteField(k, v)
	}
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename="%s"`, filename))
	h.Set("Content-Type", contentType)
	fw, err := mw.CreatePart(h)
	if err != nil {
		c.t.Fatalf("create part: %v", err)
	}
	_, _ = fw.Write(data)
	_ = mw.Close()
	req, _ := http.NewRequest(http.MethodPost, c.base+"/api/v1/documents", &buf)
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

// TestDocumentsE2E covers the documents core: upload (auth + size/type limits), owner download,
// stranger/unauth rejection, owner delete, and the finalize lock.
func TestDocumentsE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()

	owner := e.client(t, ptown)
	owner.ensureCSRF()
	if r := owner.post("/api/v1/auth/register", obj("email", "owner@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register owner: %d", r.StatusCode)
	}

	pdf := []byte("%PDF-1.4 fake license bytes")

	// --- upload a PDF → 200 + Document JSON ---
	var doc struct {
		Id               string `json:"id"`
		OriginalFilename string `json:"originalFilename"`
		ContentType      string `json:"contentType"`
		SizeBytes        int64  `json:"sizeBytes"`
	}
	r := uploadDoc(owner, "application/pdf", "license.pdf", pdf, map[string]string{"expiryDate": "2030-01-01"})
	if r.StatusCode != 200 {
		t.Fatalf("upload: want 200, got %d", r.StatusCode)
	}
	decode(t, r, &doc)
	if doc.Id == "" || doc.ContentType != "application/pdf" || doc.SizeBytes != int64(len(pdf)) {
		t.Fatalf("upload result: %+v", doc)
	}

	// --- owner downloads → 200, bytes match ---
	dl := owner.get("/api/v1/documents/" + doc.Id)
	if dl.StatusCode != 200 {
		t.Fatalf("download: want 200, got %d", dl.StatusCode)
	}
	got, _ := io.ReadAll(dl.Body)
	dl.Body.Close()
	if !bytes.Equal(got, pdf) {
		t.Fatalf("downloaded bytes mismatch: got %q", got)
	}

	// --- a different boater (stranger) → 403; unauthenticated → 401 ---
	stranger := e.client(t, ptown)
	stranger.ensureCSRF()
	if rr := stranger.post("/api/v1/auth/register", obj("email", "stranger@x.test", "password", "supersecret12")); rr.StatusCode != 200 && rr.StatusCode != 201 {
		t.Fatalf("register stranger: %d", rr.StatusCode)
	}
	if rr := stranger.get("/api/v1/documents/" + doc.Id); rr.StatusCode != 403 {
		t.Fatalf("stranger download: want 403, got %d", rr.StatusCode)
	}
	anon := e.anon(t, ptown)
	if rr := anon.get("/api/v1/documents/" + doc.Id); rr.StatusCode != 401 {
		t.Fatalf("anon download: want 401, got %d", rr.StatusCode)
	}

	// --- stranger delete → 403; owner delete → 204; then download → 404 ---
	if rr := stranger.del("/api/v1/documents/" + doc.Id); rr.StatusCode != 403 {
		t.Fatalf("stranger delete: want 403, got %d", rr.StatusCode)
	}
	if rr := owner.del("/api/v1/documents/" + doc.Id); rr.StatusCode != 204 {
		t.Fatalf("owner delete: want 204, got %d", rr.StatusCode)
	}
	if rr := owner.get("/api/v1/documents/" + doc.Id); rr.StatusCode != 404 {
		t.Fatalf("download after delete: want 404, got %d", rr.StatusCode)
	}

	// --- finalized document can't be deleted (409) ---
	var doc2 struct {
		Id string `json:"id"`
	}
	decode(t, uploadDoc(owner, "image/png", "boat.png", []byte("\x89PNGfake"), nil), &doc2)
	if _, err := e.superPool.Exec(ctx, `UPDATE documents SET finalized_at = now() WHERE id = $1`, doc2.Id); err != nil {
		t.Fatalf("finalize: %v", err)
	}
	if rr := owner.del("/api/v1/documents/" + doc2.Id); rr.StatusCode != 409 {
		t.Fatalf("delete finalized: want 409, got %d", rr.StatusCode)
	}

	// --- disallowed content-type → 415 ---
	if rr := uploadDoc(owner, "text/plain", "notes.txt", []byte("hello"), nil); rr.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("text/plain upload: want 415, got %d", rr.StatusCode)
	}
}
