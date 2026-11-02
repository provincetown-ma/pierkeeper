package api_test

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
)

// TestComplianceE2E drives the compliance section over HTTP (#266): only a super user reaches
// it; the super user rules refuse with a message; the program, a review and an evidence file
// round-trip.
func TestComplianceE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	hash, err := auth.Hash("superadminpw12")
	if err != nil {
		t.Fatal(err)
	}
	var opsID string
	if err := e.superPool.QueryRow(ctx, `INSERT INTO identities (email,password_hash,email_verified_at,display_name,is_platform_admin,status)
		VALUES ('ops@harbor.app',$1,now(),'Olive Ops',true,'active') RETURNING id::text`, hash).Scan(&opsID); err != nil {
		t.Fatal(err)
	}

	// A municipal admin is refused (AC 1).
	boss := e.anon(t, "provincetown.localhost")
	if r := boss.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	for _, path := range []string{"/api/v1/admin/compliance/overview", "/api/v1/admin/compliance/program", "/api/v1/admin/platform/people"} {
		if r := boss.get(path); r.StatusCode != 403 {
			t.Fatalf("municipal admin %s: %d, want 403", path, r.StatusCode)
		}
	}

	// Dates relative to today in Massachusetts, so the test does not age.
	ny, _ := time.LoadLocation("America/New_York")
	today := time.Now().In(ny).Format("2006-01-02")
	nextYear := time.Now().In(ny).AddDate(1, 0, 0).Format("2006-01-02")

	ops := e.anon(t, "harbor.app")
	if r := ops.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("super user login: %d", r.StatusCode)
	}

	// Search, then promote the municipal admin; they get an email (AC 2).
	var found []struct {
		Id, Email string
		SuperUser bool
	}
	decode(t, ops.get("/api/v1/admin/platform/people?q=boss"), &found)
	if len(found) != 1 || found[0].Email != "boss@ptown.test" || found[0].SuperUser {
		t.Fatalf("search: %+v", found)
	}
	bossID := found[0].Id
	var person struct {
		SuperUser bool
		Status    string
	}
	decode(t, ops.put("/api/v1/admin/platform/people/"+bossID+"/super-user", obj("superUser", true)), &person)
	if !person.SuperUser {
		t.Fatalf("promote: %+v", person)
	}
	if mail := e.mail.to("boss@ptown.test"); len(mail) == 0 || !strings.Contains(mail[len(mail)-1].Subject, "super user") {
		t.Fatalf("no super user email: %+v", mail)
	}

	// The rules refuse with a message the page can show (AC 3).
	var refusal struct{ Message string }
	r := ops.put("/api/v1/admin/platform/people/"+opsID+"/super-user", obj("superUser", false))
	if r.StatusCode != 409 {
		t.Fatalf("own role: %d", r.StatusCode)
	}
	decode(t, r, &refusal)
	if !strings.Contains(refusal.Message, "your own super user role") {
		t.Fatalf("own role message: %q", refusal.Message)
	}
	if r := ops.put("/api/v1/admin/platform/people/"+opsID+"/status", obj("status", "deactivated")); r.StatusCode != 409 {
		t.Fatalf("own account: %d", r.StatusCode)
	}

	// The program saves and reads back (AC 5); the backup cannot lose the role (AC 4).
	var prog struct {
		LegalEntity  string
		BackupId     *string
		SuperUsers   []struct{ Id, Name string }
		Reviews      []struct{ Notes string }
		NextReviewOn *string
	}
	decode(t, ops.put("/api/v1/admin/compliance/program", obj("legalEntity", "Menantic Aviation LLC", "responsibleId", opsID, "backupId", bossID, "adoptedOn", today)), &prog)
	if prog.LegalEntity != "Menantic Aviation LLC" || prog.BackupId == nil || *prog.BackupId != bossID || len(prog.SuperUsers) != 2 {
		t.Fatalf("program: %+v", prog)
	}
	r = ops.put("/api/v1/admin/platform/people/"+bossID+"/super-user", obj("superUser", false))
	if r.StatusCode != 409 {
		t.Fatalf("backup's role: %d", r.StatusCode)
	}
	decode(t, r, &refusal)
	if !strings.Contains(refusal.Message, "backup") {
		t.Fatalf("backup message: %q", refusal.Message)
	}
	var bad struct{ Message, Field string }
	r = ops.put("/api/v1/admin/compliance/program", obj("legalEntity", "", "responsibleId", opsID))
	if r.StatusCode != 400 {
		t.Fatalf("empty entity: %d", r.StatusCode)
	}
	decode(t, r, &bad)
	if bad.Field != "legalEntity" {
		t.Fatalf("empty entity field: %+v", bad)
	}

	// A review moves the next review date (AC 6).
	decode(t, ops.post("/api/v1/admin/compliance/reviews", obj("reviewedOn", today, "nextReviewOn", nextYear,
		"answers", obj("program_text", true), "notes", "First review.")), &prog)
	if len(prog.Reviews) != 1 || prog.Reviews[0].Notes != "First review." || prog.NextReviewOn == nil || *prog.NextReviewOn != nextYear {
		t.Fatalf("review: %+v", prog)
	}

	// Evidence with a PDF: add, open, delete (AC 7).
	pdf := []byte("%PDF-1.4 synthetic evidence")
	up := uploadTo(ops, "/api/v1/admin/compliance/evidence", "application/pdf", "filevault.pdf", pdf,
		map[string]string{"requirement": "17.04(5)", "title": "FileVault on", "recordedOn": today})
	if up.StatusCode != 200 {
		t.Fatalf("add evidence: %d", up.StatusCode)
	}
	var ev struct {
		Id       string
		HasFile  bool
		Filename string
	}
	decode(t, up, &ev)
	if !ev.HasFile || ev.Filename != "filevault.pdf" {
		t.Fatalf("evidence: %+v", ev)
	}
	file := ops.get("/api/v1/admin/compliance/evidence/" + ev.Id + "/file")
	body, _ := io.ReadAll(file.Body)
	file.Body.Close()
	if file.StatusCode != 200 || string(body) != string(pdf) || file.Header.Get("Cache-Control") != "private, no-store" {
		t.Fatalf("open file: %d %q", file.StatusCode, body)
	}
	bad = struct{ Message, Field string }{}
	r = uploadTo(ops, "/api/v1/admin/compliance/evidence", "application/pdf", "x.bin", []byte{0, 1, 2},
		map[string]string{"requirement": "17.04(5)", "title": "x", "recordedOn": today})
	if r.StatusCode != 400 {
		t.Fatalf("bad file type: %d", r.StatusCode)
	}
	decode(t, r, &bad)
	if bad.Field != "file" {
		t.Fatalf("bad file field: %+v", bad)
	}
	if r := ops.del("/api/v1/admin/compliance/evidence/" + ev.Id); r.StatusCode != 204 {
		t.Fatalf("delete evidence: %d", r.StatusCode)
	}
	if r := ops.get("/api/v1/admin/compliance/evidence/" + ev.Id + "/file"); r.StatusCode != 404 {
		t.Fatalf("deleted file: %d", r.StatusCode)
	}

	// The Overview lists the requirements (AC 8).
	var ov struct {
		Today string
		Items []struct{ Key, State, Link string }
	}
	decode(t, ops.get("/api/v1/admin/compliance/overview"), &ov)
	states := map[string]string{}
	for _, it := range ov.Items {
		states[it.Key] = it.State
	}
	if states["program.people"] != "ok" || states["program.adopted"] != "ok" || states["program.review"] != "ok" || states["drill"] != "missing" {
		t.Fatalf("overview: %v", states)
	}
}
