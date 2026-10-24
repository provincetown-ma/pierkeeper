package api_test

import (
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/google/uuid"
)

func TestAdminVesselCreateE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	const host = "provincetown.localhost"
	const path = "/api/v1/admin/vessels"
	login := func(c *client) {
		t.Helper()
		r := c.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass))
		if r.StatusCode != 200 {
			t.Fatalf("login: %d", r.StatusCode)
		}
		r.Body.Close()
	}
	admin := e.client(t, host)
	admin.ensureCSRF()
	login(admin)
	owner := e.client(t, host)
	owner.ensureCSRF()
	r := owner.post("/api/v1/auth/register", obj("email", "customer14@test.local", "password", "supersecret12"))
	if r.StatusCode != 200 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	r.Body.Close()
	var customerID, ownerIdentity uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT id,identity_id FROM users WHERE email='customer14@test.local'`).Scan(&customerID, &ownerIdentity); err != nil {
		t.Fatal(err)
	}
	var kayakID uuid.UUID
	if err := e.superPool.QueryRow(ctx, `SELECT id FROM vessel_types WHERE tenant_id=$1 AND slug='kayak'`, e.tenantID).Scan(&kayakID); err != nil {
		t.Fatal(err)
	}
	body := obj("customerUserId", customerID, "vesselTypeId", kayakID, "name", "Counter Kayak", "lengthFt", 12, "commercial", false)
	expect := func(c *client, b any, status int, field string) {
		t.Helper()
		r := c.post(path, b)
		defer r.Body.Close()
		raw, _ := io.ReadAll(r.Body)
		if r.StatusCode != status {
			t.Fatalf("want %d got %d: %s", status, r.StatusCode, raw)
		}
		if field != "" {
			var errBody struct{ Field string }
			if err := json.Unmarshal(raw, &errBody); err != nil || errBody.Field != field {
				t.Fatalf("field %q: %s", field, raw)
			}
		}
	}
	var customerDocID uuid.UUID
	var saved struct {
		Id            uuid.UUID
		UserID        uuid.UUID
		OwnerMemberID uuid.UUID
		OwnerEmail    string
		Name          string
	}
	r = admin.post(path, body)
	if r.StatusCode != 200 {
		b, _ := io.ReadAll(r.Body)
		t.Fatalf("create: %d %s", r.StatusCode, b)
	}
	decode(t, r, &saved)
	if saved.UserID != ownerIdentity || saved.OwnerMemberID != customerID || saved.OwnerEmail != "customer14@test.local" {
		t.Fatalf("wrong owner: %+v", saved)
	}
	var count int
	for _, query := range []string{`SELECT count(*) FROM permit_applications`, `SELECT count(*) FROM permits`, `SELECT count(*) FROM invoices`} {
		if err := e.superPool.QueryRow(ctx, query).Scan(&count); err != nil || count != 0 {
			t.Fatalf("adding vessel created business records: %s %d %v", query, count, err)
		}
	}
	for _, url := range []string{path, "/api/v1/admin/users/" + customerID.String() + "/vessels", "/api/v1/vessels/mine"} {
		c := admin
		if strings.HasSuffix(url, "/mine") {
			c = owner
		}
		var rows []struct{ Id uuid.UUID }
		decode(t, c.get(url), &rows)
		if len(rows) != 1 || rows[0].Id != saved.Id {
			t.Fatalf("not visible at %s: %+v", url, rows)
		}
	}
	for _, suffix := range []string{"", "/photos", "/messages", "/timeline"} {
		r := admin.get(path + "/" + saved.Id.String() + suffix)
		if r.StatusCode != 200 {
			t.Fatalf("new vessel detail %s: %d", suffix, r.StatusCode)
		}
		r.Body.Close()
	}
	var mine []struct{ Id uuid.UUID }
	decode(t, admin.get("/api/v1/vessels/mine"), &mine)
	if len(mine) != 0 {
		t.Fatal("vessel assigned to staff")
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='vessel.create' AND target_user_id=$1 AND actor_user_id=$2`, customerID, e.ownerID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("audit: %d %v", count, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='vessel.added' AND vessel_id=$1 AND subject_user_id=$2`, saved.Id, customerID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("feed: %d %v", count, err)
	}
	t.Run("authorization_and_invalid_input", func(t *testing.T) {
		expect(owner, body, 403, "")
		anon := e.client(t, host)
		anon.ensureCSRF()
		expect(anon, body, 401, "")
		noCSRF := e.client(t, host)
		noCSRF.ensureCSRF()
		login(noCSRF)
		noCSRF.csrf = ""
		expect(noCSRF, body, 403, "")
		expect(admin, obj("customerUserId", uuid.New(), "vesselTypeId", kayakID, "lengthFt", 12, "commercial", false), 400, "customerUserId")
		expect(admin, obj("customerUserId", customerID, "vesselTypeId", kayakID, "lengthFt", 0, "commercial", false), 400, "length")
		expect(admin, obj("customerUserId", customerID, "vesselTypeId", kayakID, "lengthFt", 12, "commercial", false, "fieldValues", obj("unknown_key", "x")), 400, "field.unknown_key")
		if _, err := e.superPool.Exec(ctx, `UPDATE users SET status='deactivated' WHERE id=$1`, customerID); err != nil {
			t.Fatal(err)
		}
		expect(admin, body, 400, "customerUserId")
		if _, err := e.superPool.Exec(ctx, `UPDATE users SET status='active' WHERE id=$1`, customerID); err != nil {
			t.Fatal(err)
		}
		if _, err := e.superPool.Exec(ctx, `UPDATE vessel_types SET active=false WHERE id=$1`, kayakID); err != nil {
			t.Fatal(err)
		}
		expect(admin, body, 400, "vesselTypeId")
		if _, err := e.superPool.Exec(ctx, `UPDATE vessel_types SET active=true WHERE id=$1`, kayakID); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("customer_documents_and_private_insurance", func(t *testing.T) {
		if _, err := e.superPool.Exec(ctx, `INSERT INTO vessel_type_fields (tenant_id,vessel_type_id,field_key,label,field_type,show,requirement) VALUES ($1,$2,'registration_doc','Registration document','document','always','required_to_submit')`, e.tenantID, kayakID); err != nil {
			t.Fatal(err)
		}
		expect(admin, body, 400, "field.registration_doc")
		var doc struct{ Id uuid.UUID }
		r := uploadPhoto(admin, "/api/v1/admin/users/"+customerID.String()+"/documents", "image/png", pngBytes(t, 8, 8), nil)
		if r.StatusCode != 200 {
			b, _ := io.ReadAll(r.Body)
			t.Fatalf("customer upload: %d %s", r.StatusCode, b)
		}
		decode(t, r, &doc)
		customerDocID = doc.Id
		var docOwner uuid.UUID
		if err := e.superPool.QueryRow(ctx, `SELECT identity_id FROM documents WHERE id=$1`, doc.Id).Scan(&docOwner); err != nil || docOwner != ownerIdentity {
			t.Fatalf("doc owner %s %v", docOwner, err)
		}
		docBody := obj("customerUserId", customerID, "vesselTypeId", kayakID, "name", "With document", "lengthFt", 13, "commercial", false, "fieldValues", obj("registration_doc", doc.Id))
		expect(admin, docBody, 200, "")
		for _, url := range []string{"/api/v1/admin/documents/" + doc.Id.String(), "/api/v1/documents/" + doc.Id.String()} {
			c := admin
			if !strings.Contains(url, "/admin/") {
				c = owner
			}
			r := c.get(url)
			if r.StatusCode != 200 {
				t.Fatalf("customer doc download %s: %d", url, r.StatusCode)
			}
			r.Body.Close()
		}
		var privatePolicy struct{ Id uuid.UUID }
		decode(t, owner.post("/api/v1/insurance-policies", obj("insuredName", "Private fleet")), &privatePolicy)
		expect(admin, obj("customerUserId", customerID, "vesselTypeId", kayakID, "lengthFt", 12, "commercial", false, "insurancePolicyId", privatePolicy.Id), 400, "insurance")
		if _, err := e.superPool.Exec(ctx, `UPDATE vessels SET insurance_policy_id=$1 WHERE id=$2`, privatePolicy.Id, saved.Id); err != nil {
			t.Fatal(err)
		}
		expect(admin, obj("customerUserId", customerID, "vesselTypeId", kayakID, "lengthFt", 12, "commercial", false, "insurancePolicyId", privatePolicy.Id, "fieldValues", obj("registration_doc", doc.Id)), 200, "")
		// Staff's own upload cannot be attached to the customer vessel, even if the id is known.
		var staffDoc struct{ Id uuid.UUID }
		decode(t, uploadPhoto(admin, "/api/v1/documents", "image/png", pngBytes(t, 8, 8), nil), &staffDoc)
		expect(admin, obj("customerUserId", customerID, "vesselTypeId", kayakID, "lengthFt", 12, "commercial", false, "fieldValues", obj("registration_doc", staffDoc.Id)), 400, "field.registration_doc")
	})
	t.Run("cross_town_isolation", func(t *testing.T) {
		var otherTid, otherMember uuid.UUID
		if err := e.superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('other14','Other town') RETURNING id`).Scan(&otherTid); err != nil {
			t.Fatal(err)
		}
		if _, err := e.superPool.Exec(ctx, `INSERT INTO tenant_domains (tenant_id,hostname,is_primary) VALUES ($1,'other14.localhost',true)`, otherTid); err != nil {
			t.Fatal(err)
		}
		if err := e.superPool.QueryRow(ctx, `INSERT INTO users (tenant_id,identity_id,email,role,status) SELECT $1,identity_id,email,'admin','active' FROM users WHERE id=$2 RETURNING id`, otherTid, e.ownerID).Scan(&otherMember); err != nil {
			t.Fatal(err)
		}
		if err := e.vessels.SeedDefaults(ctx, otherTid); err != nil {
			t.Fatal(err)
		}
		var otherType uuid.UUID
		if err := e.superPool.QueryRow(ctx, `SELECT id FROM vessel_types WHERE tenant_id=$1 AND slug='kayak'`, otherTid).Scan(&otherType); err != nil {
			t.Fatal(err)
		}
		expect(admin, obj("customerUserId", otherMember, "vesselTypeId", kayakID, "lengthFt", 12, "commercial", false), 400, "customerUserId")
		expect(admin, obj("customerUserId", customerID, "vesselTypeId", otherType, "lengthFt", 12, "commercial", false), 400, "vesselTypeId")
		otherAdmin := e.client(t, "other14.localhost")
		otherAdmin.ensureCSRF()
		login(otherAdmin)
		var rows []struct{ Id uuid.UUID }
		decode(t, otherAdmin.get(path), &rows)
		if len(rows) != 0 {
			t.Fatal("vessels leaked to another town")
		}
		for _, suffix := range []string{"", "/photos", "/messages", "/timeline"} {
			r := otherAdmin.get(path + "/" + saved.Id.String() + suffix)
			if r.StatusCode != 404 {
				t.Fatalf("other town detail %s: %d", suffix, r.StatusCode)
			}
			r.Body.Close()
		}
		r := otherAdmin.get("/api/v1/admin/documents/" + customerDocID.String())
		if r.StatusCode != 404 {
			t.Fatalf("other town document %d", r.StatusCode)
		}
		r.Body.Close()
		// Verify the security-invoker view and the table as harbor_app, independently of handlers.
		if err := e.store.WithTenantTx(ctx, otherTid, func(q *gen.Queries) error {
			vs, err := q.ListVesselsUsedAtTenant(ctx)
			if err == nil && len(vs) != 0 {
				t.Fatal("view bypassed RLS")
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
		r = uploadPhoto(otherAdmin, "/api/v1/admin/users/"+customerID.String()+"/documents", "image/png", pngBytes(t, 8, 8), nil)
		if r.StatusCode != 400 {
			t.Fatalf("other town upload: %d", r.StatusCode)
		}
		r.Body.Close()
	})
	// All refused writes must leave no global or registration rows behind.
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM vessels`).Scan(&count); err != nil || count != 3 {
		t.Fatalf("partial vessel writes: %d %v", count, err)
	}
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM tenant_vessel_registrations`).Scan(&count); err != nil || count != 3 {
		t.Fatalf("partial registrations: %d %v", count, err)
	}
}
