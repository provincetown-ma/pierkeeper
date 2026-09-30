package api_test

import (
	"testing"
)

// TestPersonFiltersE2E: the admin person page reads ONE customer's applications, permits and
// invoices through optional filters on the admin lists, and the admin charges list says whose
// charge each line is. Two customers apply; only one is granted (and so invoiced).
func TestPersonFiltersE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	var pt struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Skiff rack", "priceCents", 3000, "glCodeId", glCodeID(t, admin, "7300-SKIFF"), "active", true,
		"billingPeriod", "annual", "spatialMode", "none",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &pt)

	apply := func(email string) string {
		t.Helper()
		c := e.client(t, ptown)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("register %s: %d", email, r.StatusCode)
		}
		completeProfile(t, c)
		var app struct{ Id string }
		decode(t, c.post("/api/v1/applications", obj("permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"))), &app)
		return app.Id
	}
	appA := apply("person-a@x.test")
	appB := apply("person-b@x.test")
	if r := admin.post("/api/v1/admin/applications/"+appA+"/grant", obj("permitNumber", "SK-1")); r.StatusCode != 204 {
		t.Fatalf("grant A: %d", r.StatusCode)
	}

	var users []struct {
		Id    string `json:"id"`
		Email string `json:"email"`
	}
	decode(t, admin.get("/api/v1/admin/users?role=user"), &users)
	idOf := map[string]string{}
	for _, u := range users {
		idOf[u.Email] = u.Id
	}
	a, b := idOf["person-a@x.test"], idOf["person-b@x.test"]
	if a == "" || b == "" {
		t.Fatalf("both customers must be listed: %+v", users)
	}

	var apps []struct{ Id string }
	decode(t, admin.get("/api/v1/admin/applications?userId="+b), &apps)
	if len(apps) != 1 || apps[0].Id != appB {
		t.Fatalf("B's applications only: %+v", apps)
	}
	var permits []struct {
		PermitNumber string `json:"permitNumber"`
		HolderUserId string `json:"holderUserId"`
	}
	decode(t, admin.get("/api/v1/admin/permits?holderUserId="+a), &permits)
	if len(permits) != 1 || permits[0].PermitNumber != "SK-1" {
		t.Fatalf("A's permit only: %+v", permits)
	}
	decode(t, admin.get("/api/v1/admin/permits?holderUserId="+b), &permits)
	if len(permits) != 0 {
		t.Fatalf("B has no permit: %+v", permits)
	}
	var invoices []struct {
		HolderUserId string `json:"holderUserId"`
		BalanceCents int    `json:"balanceCents"`
	}
	decode(t, admin.get("/api/v1/admin/invoices?holderUserId="+a), &invoices)
	if len(invoices) != 1 || invoices[0].HolderUserId != a || invoices[0].BalanceCents != 3000 {
		t.Fatalf("A's invoice only: %+v", invoices)
	}
	decode(t, admin.get("/api/v1/admin/invoices?holderUserId="+b), &invoices)
	if len(invoices) != 0 {
		t.Fatalf("B has no invoice: %+v", invoices)
	}
	// Unfiltered, the lists still hold everyone's.
	decode(t, admin.get("/api/v1/admin/applications"), &apps)
	if len(apps) < 2 {
		t.Fatalf("the unfiltered queue keeps every application: %+v", apps)
	}

	var charges []struct {
		HolderUserId string `json:"holderUserId"`
		HolderEmail  string `json:"holderEmail"`
	}
	decode(t, admin.get("/api/v1/admin/charges"), &charges)
	saw := false
	for _, c := range charges {
		if c.HolderUserId == a && c.HolderEmail == "person-a@x.test" {
			saw = true
		}
	}
	if !saw {
		t.Fatalf("the admin charges list must say whose charge it is: %+v", charges)
	}
}
