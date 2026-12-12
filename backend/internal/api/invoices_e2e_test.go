package api_test

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// TestInvoicesE2E exercises finance slice 2: auto-invoicing at the lifecycle raise
// sites (grant / renewal / waitlist fee), the tracked invoice email, holder/admin
// reads (404 no-leak), HM manual invoices + resend + void + invoice-level offline
// record-payment (the payments table's first use), void-path invoice sync, and the
// per-charge payment upgrade.
func TestInvoicesE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "ptown"
	ctx := context.Background()

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}

	type permitType struct {
		ID     string `json:"id"`
		Fields []struct {
			ID string `json:"id"`
		} `json:"fields"`
	}
	mkUser := func(email string) *client {
		c := e.client(t, ptown)
		c.ensureCSRF()
		if r := c.post("/api/v1/auth/register", obj("email", email, "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
			t.Fatalf("register %s: %d", email, r.StatusCode)
		}
		completeProfile(t, c)
		return c
	}
	apply := func(c *client, pt permitType) string {
		var res struct{ Id, Status string }
		decode(t, c.post("/api/v1/applications", obj(
			"permitTypeId", pt.ID, "fieldValues", obj(pt.Fields[0].ID, "hi"),
		)), &res)
		if res.Id == "" {
			t.Fatalf("apply for %s: empty id (%+v)", pt.ID, res)
		}
		return res.Id
	}

	type apiInvoice struct {
		ID           string  `json:"id"`
		Reference    string  `json:"reference"`
		Status       string  `json:"status"`
		Memo         string  `json:"memo"`
		TotalCents   int     `json:"totalCents"`
		BalanceCents int     `json:"balanceCents"`
		PaidAt       *string `json:"paidAt"`
		HolderEmail  *string `json:"holderEmail"`
		Charges      []struct {
			Kind        string `json:"kind"`
			Description string `json:"description"`
			AmountCents int    `json:"amountCents"`
			GlCode      string `json:"glCode"`
			Status      string `json:"status"`
			Method      string `json:"method"`
			InvoiceID   string `json:"invoiceId"`
		} `json:"charges"`
	}
	type mineResp struct {
		Invoices []apiInvoice `json:"invoices"`
	}

	// --- 1. grant a priced, renewable type → one invoice + one tracked email ---
	var priced permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Dock slip", "priceCents", 35000, "glCodeId", glCodeID(t, admin, "7300-DOCK"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "renewable", true, "renewalGraceDays", 30,
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &priced)
	holder := mkUser("inv-holder@x.test")
	appID := apply(holder, priced)
	if r := admin.post("/api/v1/admin/applications/"+appID+"/grant", obj("permitNumber", "DOCK-1")); r.StatusCode != 204 {
		t.Fatalf("grant: %d", r.StatusCode)
	}

	var mine mineResp
	decode(t, holder.get("/api/v1/invoices/mine"), &mine)
	if len(mine.Invoices) != 1 {
		t.Fatalf("holder should have 1 invoice, got %d", len(mine.Invoices))
	}
	inv := mine.Invoices[0]
	if !regexp.MustCompile(`^\d{4}-0001$`).MatchString(inv.Reference) {
		t.Fatalf("first invoice reference should be YYYY-0001, got %q", inv.Reference)
	}
	if inv.Status != "open" || inv.TotalCents != 35000 || inv.BalanceCents != 35000 {
		t.Fatalf("grant invoice: %+v", inv)
	}
	// ONE email for the grant and its fee: the news, the invoice, and a button to the permit
	// page, where the fee is paid. Tracked, and recorded with the invoice.
	mails := e.mail.to("inv-holder@x.test")
	grantMails, invMails := 0, 0
	for _, m := range mails {
		if strings.HasPrefix(m.Subject, "Invoice ") {
			invMails++
		}
		if strings.Contains(m.Subject, "permit is granted") {
			grantMails++
			if !strings.Contains(m.TextBody, "Invoice "+inv.Reference) || !strings.Contains(m.TextBody, "Total due: $350.00.") ||
				!strings.Contains(m.TextBody, "/permits/") || !strings.Contains(m.TextBody, "View your permit and pay") {
				t.Fatalf("the grant email carries the invoice and the permit link:\n%s", m.TextBody)
			}
			if !m.Track {
				t.Fatal("the grant email must be tracked (Track:true)")
			}
		}
		if strings.Contains(m.TextBody, "mark it paid") {
			t.Fatalf("no email says the office marks it paid: %s", m.Subject)
		}
	}
	if grantMails != 1 || invMails != 0 {
		t.Fatalf("want one merged grant email and no separate invoice email, got %d + %d", grantMails, invMails)
	}
	var trackedRows int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM email_messages WHERE kind='status_granted' AND invoice_id=$1`, inv.ID).Scan(&trackedRows); err != nil {
		t.Fatalf("email_messages: %v", err)
	}
	if trackedRows != 1 {
		t.Fatalf("want the grant email recorded with the invoice, got %d", trackedRows)
	}

	// --- 2. detail read scoping: holder 200 (with lines, but no GL code: it is internal),
	// stranger 404, admin 200, unknown 404 ---
	var detail apiInvoice
	decode(t, holder.get("/api/v1/invoices/"+inv.ID), &detail)
	if len(detail.Charges) != 1 || detail.Charges[0].Kind != "permit_fee" || detail.Charges[0].GlCode != "" || detail.Charges[0].InvoiceID != inv.ID {
		t.Fatalf("invoice detail lines: %+v", detail.Charges)
	}
	stranger := mkUser("inv-stranger@x.test")
	if r := stranger.get("/api/v1/invoices/" + inv.ID); r.StatusCode != 404 {
		t.Fatalf("stranger invoice read: want 404, got %d", r.StatusCode)
	}
	if r := admin.get("/api/v1/invoices/" + inv.ID); r.StatusCode != 200 {
		t.Fatalf("admin invoice read: want 200, got %d", r.StatusCode)
	}
	if r := holder.get("/api/v1/invoices/" + uuid.NewString()); r.StatusCode != 404 {
		t.Fatalf("unknown invoice read: want 404, got %d", r.StatusCode)
	}

	// --- 3. renewal → a SECOND invoice (number 2) + email ---
	var permitID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT id::text FROM permits WHERE application_id=$1`, appID).Scan(&permitID); err != nil {
		t.Fatalf("permit id: %v", err)
	}
	if r := holder.post("/api/v1/permits/"+permitID+"/renew", nil); r.StatusCode != 204 {
		t.Fatalf("renew: %d", r.StatusCode)
	}
	decode(t, holder.get("/api/v1/invoices/mine"), &mine)
	if len(mine.Invoices) != 2 {
		t.Fatalf("after renewal holder should have 2 invoices, got %d", len(mine.Invoices))
	}
	sawRenewal := false
	for _, i := range mine.Invoices {
		if strings.HasSuffix(i.Reference, "-0002") {
			sawRenewal = true
		}
	}
	if !sawRenewal {
		t.Fatalf("renewal invoice should be number 2: %+v", mine.Invoices)
	}

	// --- 4. waitlist fee → invoice; withdraw voids fee AND invoice; decline-offer(leave) too ---
	var wl permitType
	decode(t, admin.post("/api/v1/admin/permit-types", obj(
		"name", "Waitlist inv", "priceCents", 0, "glCodeId", glCodeID(t, admin, "7400-WL"), "active", true,
		"billingPeriod", "seasonal", "spatialMode", "none", "waitlistFeeCents", 5000, "waitlistMode", "always",
		"fields", []any{obj("label", "Notes", "type", "text", "requirement", "required_to_submit")},
	)), &wl)
	wlUser := mkUser("inv-wl@x.test")
	wlApp := apply(wlUser, wl)
	var wlMine mineResp
	decode(t, wlUser.get("/api/v1/invoices/mine"), &wlMine)
	if len(wlMine.Invoices) != 1 || wlMine.Invoices[0].BalanceCents != 5000 {
		t.Fatalf("waitlist fee invoice: %+v", wlMine.Invoices)
	}
	if r := wlUser.post("/api/v1/applications/"+wlApp+"/withdraw", nil); r.StatusCode != 204 {
		t.Fatalf("withdraw: %d", r.StatusCode)
	}
	decode(t, wlUser.get("/api/v1/invoices/mine"), &wlMine)
	if wlMine.Invoices[0].Status != "void" {
		t.Fatalf("withdrawn waitlist fee invoice should be void, got %q", wlMine.Invoices[0].Status)
	}
	// decline-offer (leave) exercises the waitlist.go teardown path.
	leaveUser := mkUser("inv-leave@x.test")
	leaveApp := apply(leaveUser, wl)
	if r := admin.post("/api/v1/admin/applications/"+leaveApp+"/offer", nil); r.StatusCode != 204 {
		t.Fatalf("offer: %d", r.StatusCode)
	}
	if r := leaveUser.post("/api/v1/applications/"+leaveApp+"/decline-offer", obj("stay", false)); r.StatusCode != 204 {
		t.Fatalf("decline-leave: %d", r.StatusCode)
	}
	var leaveMine mineResp
	decode(t, leaveUser.get("/api/v1/invoices/mine"), &leaveMine)
	if len(leaveMine.Invoices) != 1 || leaveMine.Invoices[0].Status != "void" {
		t.Fatalf("decline-leave waitlist fee invoice should be void: %+v", leaveMine.Invoices)
	}

	// --- 5. HM manual invoice + validation ---
	miscGL := glCodeID(t, admin, "6000-MISC")
	var holderUserID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT holder_user_id::text FROM permits WHERE application_id=$1`, appID).Scan(&holderUserID); err != nil {
		t.Fatalf("holder user id: %v", err)
	}
	var manual apiInvoice
	decode(t, admin.post("/api/v1/admin/invoices", obj(
		"holderUserId", holderUserID, "memo", "Dock repair",
		"lines", []any{
			obj("description", "Cleat replacement", "amountCents", 2500, "glCodeId", miscGL),
			obj("description", "Line disposal", "amountCents", 1500, "glCodeId", miscGL),
		},
	)), &manual)
	if manual.ID == "" || manual.TotalCents != 4000 || manual.BalanceCents != 4000 || len(manual.Charges) != 2 {
		t.Fatalf("manual invoice: %+v", manual)
	}
	if manual.Charges[0].Kind != "manual" || manual.Charges[0].GlCode != "6000-MISC" {
		t.Fatalf("manual line should snapshot the registry code: %+v", manual.Charges[0])
	}
	// Validation: empty lines, zero amount, unknown gl → 400; non-admin → 403.
	if c := admin.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID, "lines", []any{})).StatusCode; c != 400 {
		t.Fatalf("empty lines: want 400, got %d", c)
	}
	if c := admin.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID,
		"lines", []any{obj("description", "X", "amountCents", 0, "glCodeId", miscGL)})).StatusCode; c != 400 {
		t.Fatalf("zero amount: want 400, got %d", c)
	}
	if c := admin.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID,
		"lines", []any{obj("description", "X", "amountCents", 100, "glCodeId", uuid.NewString())})).StatusCode; c != 400 {
		t.Fatalf("unknown gl: want 400, got %d", c)
	}
	if c := stranger.post("/api/v1/admin/invoices", obj("holderUserId", holderUserID,
		"lines", []any{obj("description", "X", "amountCents", 100, "glCodeId", miscGL)})).StatusCode; c != 403 {
		t.Fatalf("non-admin create: want 403, got %d", c)
	}
	// A globally valid membership from another tenant must not bypass RLS through the FK.
	var otherTenant, otherHolder string
	if err := e.superPool.QueryRow(ctx,
		`INSERT INTO tenants (slug,name) VALUES ('invoice-other','Invoice Other') RETURNING id`).Scan(&otherTenant); err != nil {
		t.Fatalf("other tenant: %v", err)
	}
	if err := e.superPool.QueryRow(ctx,
		`WITH ident AS (INSERT INTO identities (status) VALUES ('active') RETURNING id),
		  e AS (INSERT INTO identity_emails (identity_id,email,is_primary) SELECT id,'other-holder@x.test',true FROM ident)
		 INSERT INTO users (tenant_id,identity_id,email,role)
		 SELECT $1,id,'other-holder@x.test','user' FROM ident RETURNING id`, otherTenant).Scan(&otherHolder); err != nil {
		t.Fatalf("other holder: %v", err)
	}
	if c := admin.post("/api/v1/admin/invoices", obj("holderUserId", otherHolder,
		"lines", []any{obj("description", "Cross tenant", "amountCents", 100, "glCodeId", miscGL)})).StatusCode; c != 400 {
		t.Fatalf("cross-tenant holder: want 400, got %d", c)
	}
	var crossTenantRows int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM invoices WHERE tenant_id=$1 AND holder_user_id=$2`, e.tenantID, otherHolder).Scan(&crossTenantRows); err != nil {
		t.Fatalf("cross-tenant invoice count: %v", err)
	}
	if crossTenantRows != 0 {
		t.Fatalf("cross-tenant invoice rows committed: %d", crossTenantRows)
	}

	// --- 6. invoice-level record-payment: payments row + all lines paid + invoice paid ---
	if r := admin.post("/api/v1/admin/invoices/"+manual.ID+"/record-payment", obj("method", "check", "reference", "#555")); r.StatusCode != 204 {
		t.Fatalf("record invoice payment: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/invoices/"+manual.ID), &manual)
	if manual.Status != "paid" || manual.PaidAt == nil || manual.BalanceCents != 0 {
		t.Fatalf("after payment: %+v", manual)
	}
	for _, c := range manual.Charges {
		if c.Status != "paid" || c.Method != "check" {
			t.Fatalf("line not settled: %+v", c)
		}
	}
	var payAmount int
	var payStatus string
	if err := e.superPool.QueryRow(ctx,
		`SELECT p.amount_cents, p.status FROM payments p
		 JOIN charges c ON c.payment_id = p.id
		 WHERE c.invoice_id = $1 LIMIT 1`, manual.ID).Scan(&payAmount, &payStatus); err != nil {
		t.Fatalf("payments row: %v", err)
	}
	if payAmount != 4000 || payStatus != "succeeded" {
		t.Fatalf("payments row: amount=%d status=%q", payAmount, payStatus)
	}
	// Nothing owed anymore → 409.
	if c := admin.post("/api/v1/admin/invoices/"+manual.ID+"/record-payment", obj("method", "cash")).StatusCode; c != 409 {
		t.Fatalf("re-record: want 409, got %d", c)
	}
	// Bad method → 400.
	if c := admin.post("/api/v1/admin/invoices/"+inv.ID+"/record-payment", obj("method", "bitcoin")).StatusCode; c != 400 {
		t.Fatalf("bad method: want 400, got %d", c)
	}

	// --- 7. void rules: paid lines block (409); an open invoice voids cleanly ---
	if c := admin.post("/api/v1/admin/invoices/"+manual.ID+"/void", nil).StatusCode; c != 409 {
		t.Fatalf("void paid invoice: want 409, got %d", c)
	}
	if r := admin.post("/api/v1/admin/invoices/"+inv.ID+"/void", nil); r.StatusCode != 204 {
		t.Fatalf("void open invoice: %d", r.StatusCode)
	}
	decode(t, admin.get("/api/v1/invoices/"+inv.ID), &detail)
	if detail.Status != "void" || detail.Charges[0].Status != "void" {
		t.Fatalf("voided invoice: %+v", detail)
	}

	// --- 8. resend: 204 + another email; unknown 404; admin list filter ---
	before := len(e.mail.to("inv-holder@x.test"))
	if r := admin.post("/api/v1/admin/invoices/"+manual.ID+"/resend", nil); r.StatusCode != 204 {
		t.Fatalf("resend: %d", r.StatusCode)
	}
	if after := len(e.mail.to("inv-holder@x.test")); after != before+1 {
		t.Fatalf("resend should send one more email (%d → %d)", before, after)
	}
	if c := admin.post("/api/v1/admin/invoices/"+uuid.NewString()+"/resend", nil).StatusCode; c != 404 {
		t.Fatalf("resend unknown: want 404, got %d", c)
	}
	var adminList []apiInvoice
	decode(t, admin.get("/api/v1/admin/invoices?status=paid"), &adminList)
	for _, i := range adminList {
		if i.Status != "paid" {
			t.Fatalf("?status=paid returned %q", i.Status)
		}
		if i.HolderEmail == nil {
			t.Fatal("admin list should carry holder email")
		}
	}

	// --- 9. per-charge record-payment settles its invoice + mints a payments row ---
	// The renewal invoice (open, one owed 35000 line) — pay its charge individually.
	var renewChargeID, renewInvoiceID string
	if err := e.superPool.QueryRow(ctx,
		`SELECT c.id::text, c.invoice_id::text FROM charges c
		 JOIN invoices i ON i.id = c.invoice_id
		 WHERE c.status='owed' AND i.invoice_number=2 AND i.tenant_id=$1`, e.tenantID).Scan(&renewChargeID, &renewInvoiceID); err != nil {
		t.Fatalf("renewal charge: %v", err)
	}
	if r := admin.post("/api/v1/admin/charges/"+renewChargeID+"/record-payment", obj("method", "cash")); r.StatusCode != 204 {
		t.Fatalf("per-charge payment: %d", r.StatusCode)
	}
	var renewStatus string
	if err := e.superPool.QueryRow(ctx, `SELECT status FROM invoices WHERE id=$1`, renewInvoiceID).Scan(&renewStatus); err != nil {
		t.Fatalf("renewal invoice status: %v", err)
	}
	if renewStatus != "paid" {
		t.Fatalf("per-charge payment should settle its invoice, got %q", renewStatus)
	}
	var perChargePayments int
	if err := e.superPool.QueryRow(ctx,
		`SELECT count(*) FROM payments p JOIN charges c ON c.payment_id = p.id WHERE c.id=$1`, renewChargeID).Scan(&perChargePayments); err != nil {
		t.Fatalf("per-charge payments row: %v", err)
	}
	if perChargePayments != 1 {
		t.Fatalf("per-charge payment should mint a payments row, got %d", perChargePayments)
	}

	// --- 10. concurrent offline settlement never leaves a phantom succeeded payment ---
	seedRaceInvoice := func(t *testing.T, number int) (uuid.UUID, uuid.UUID) {
		t.Helper()
		var invoiceID, chargeID uuid.UUID
		if err := e.superPool.QueryRow(ctx,
			`INSERT INTO invoices (tenant_id,invoice_number,holder_user_id,memo,created_by_user_id)
			 VALUES ($1,$2,$3,'Offline settlement race',$3) RETURNING id`,
			e.tenantID, number, e.ownerID).Scan(&invoiceID); err != nil {
			t.Fatalf("seed race invoice: %v", err)
		}
		if err := e.superPool.QueryRow(ctx,
			`INSERT INTO charges (tenant_id,holder_user_id,kind,invoice_id,description,amount_cents,gl_code)
			 VALUES ($1,$2,'manual',$3,'Race line',2500,'RACE') RETURNING id`,
			e.tenantID, e.ownerID, invoiceID).Scan(&chargeID); err != nil {
			t.Fatalf("seed race charge: %v", err)
		}
		return invoiceID, chargeID
	}

	runSettlementRace := func(t *testing.T, path, reference string, chargeID uuid.UUID, lockKey int32, invoiceConflict bool) {
		t.Helper()
		gate, err := e.superPool.Acquire(ctx)
		if err != nil {
			t.Fatalf("acquire race gate connection: %v", err)
		}
		defer gate.Release()
		if _, err := gate.Exec(ctx, `SELECT pg_advisory_lock($1)`, lockKey); err != nil {
			t.Fatalf("lock race gate: %v", err)
		}
		gateHeld := true
		defer func() {
			if gateHeld {
				_, _ = gate.Exec(context.Background(), `SELECT pg_advisory_unlock($1)`, lockKey)
			}
		}()

		if _, err := e.superPool.Exec(ctx, `
			CREATE OR REPLACE FUNCTION test_gate_offline_settlement() RETURNS trigger
			LANGUAGE plpgsql AS $fn$
			BEGIN
			  IF OLD.status = 'owed' AND NEW.status = 'paid' AND NEW.id = TG_ARGV[0]::uuid THEN
			    PERFORM pg_advisory_xact_lock(TG_ARGV[1]::bigint);
			  END IF;
			  RETURN NEW;
			END;
			$fn$`); err != nil {
			t.Fatalf("create race gate function: %v", err)
		}
		if _, err := e.superPool.Exec(ctx, fmt.Sprintf(
			`CREATE TRIGGER aaa_test_gate_offline_settlement BEFORE UPDATE ON charges
			 FOR EACH ROW EXECUTE FUNCTION test_gate_offline_settlement('%s','%d')`, chargeID, lockKey)); err != nil {
			t.Fatalf("create race gate trigger: %v", err)
		}
		defer func() {
			_, _ = e.superPool.Exec(context.Background(), `DROP TRIGGER IF EXISTS aaa_test_gate_offline_settlement ON charges`)
			_, _ = e.superPool.Exec(context.Background(), `DROP FUNCTION IF EXISTS test_gate_offline_settlement()`)
		}()

		statuses := make(chan int, 2)
		post := func() {
			r := admin.post(path, obj("method", "cash", "reference", reference))
			status := r.StatusCode
			_ = r.Body.Close()
			statuses <- status
		}
		go post()

		waitForLocks := func(want int) {
			t.Helper()
			deadline := time.Now().Add(5 * time.Second)
			for {
				var waiting int
				if err := e.superPool.QueryRow(ctx, `
					SELECT count(*) FROM pg_stat_activity
					WHERE datname = current_database()
					  AND wait_event_type = 'Lock'
					  AND (position('UPDATE charges SET status' in query) > 0
					       OR position('FOR UPDATE' in query) > 0)`).Scan(&waiting); err != nil {
					t.Fatalf("inspect settlement race locks: %v", err)
				}
				if waiting >= want {
					return
				}
				if time.Now().After(deadline) {
					t.Fatalf("timed out waiting for %d settlement update locks (saw %d)", want, waiting)
				}
				time.Sleep(10 * time.Millisecond)
			}
		}
		waitForLocks(1) // the first updater owns the row and is waiting at the test gate
		go post()
		// The second request is blocked too: on the invoice lock (invoice-level payment) or the
		// charge lock (per-charge payment), taken BEFORE it reads what is owed. It reads the
		// settled ledger once the first commits, so it can never record money twice.
		waitForLocks(2)

		var unlocked bool
		if err := gate.QueryRow(ctx, `SELECT pg_advisory_unlock($1)`, lockKey).Scan(&unlocked); err != nil || !unlocked {
			t.Fatalf("unlock race gate: unlocked=%v err=%v", unlocked, err)
		}
		gateHeld = false

		codes := make([]int, 0, 2)
		for len(codes) < 2 {
			select {
			case status := <-statuses:
				codes = append(codes, status)
			case <-time.After(5 * time.Second):
				t.Fatalf("timed out waiting for settlement race responses; got %v", codes)
			}
		}
		if invoiceConflict {
			if !((codes[0] == 204 && codes[1] == 409) || (codes[0] == 409 && codes[1] == 204)) {
				t.Fatalf("invoice race statuses: got %v, want one 204 and one 409", codes)
			}
		} else if codes[0] != 204 || codes[1] != 204 {
			t.Fatalf("per-charge race statuses: got %v, want two 204 no-ops", codes)
		}

		var payments int
		if err := e.superPool.QueryRow(ctx,
			`SELECT count(*) FROM payments WHERE tenant_id=$1 AND reference=$2`, e.tenantID, reference).Scan(&payments); err != nil {
			t.Fatalf("count race payments: %v", err)
		}
		if payments != 1 {
			t.Fatalf("concurrent settlement committed %d succeeded payments, want 1", payments)
		}
	}

	t.Run("invoice settlement conflict rolls back losing payment", func(t *testing.T) {
		invoiceID, chargeID := seedRaceInvoice(t, 9001)
		runSettlementRace(t, "/api/v1/admin/invoices/"+invoiceID.String()+"/record-payment", "invoice-race", chargeID, 940001, true)
	})
	t.Run("per-charge stale click rolls back losing payment", func(t *testing.T) {
		_, chargeID := seedRaceInvoice(t, 9002)
		runSettlementRace(t, "/api/v1/admin/charges/"+chargeID.String()+"/record-payment", "charge-race", chargeID, 940002, false)
	})
}
