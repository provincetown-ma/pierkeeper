package feed_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestCatalog checks that every kind has a valid category and prominence, and that the audit
// actions map to kinds in the catalog.
func TestCatalog(t *testing.T) {
	cats := map[string]bool{}
	for _, c := range feed.Categories {
		cats[c] = true
	}
	for k, v := range feed.Kinds {
		if !cats[v.Category] {
			t.Errorf("%s: bad category %q", k, v.Category)
		}
		if v.Prominence != feed.Major && v.Prominence != feed.Minor {
			t.Errorf("%s: bad prominence %q", k, v.Prominence)
		}
		if strings.HasPrefix(k, "email.") && v.Prominence != feed.Minor {
			t.Errorf("%s: email rows are minor", k)
		}
		if strings.HasPrefix(k, "system.") && (v.Prominence != feed.Minor || v.Category != feed.CategorySystem) {
			t.Errorf("%s: system rows are minor, in the system category", k)
		}
	}
	for _, e := range feed.Exempt {
		if _, ok := feed.Kinds[e]; ok {
			t.Errorf("%s is exempt and also in the catalog", e)
		}
	}
	for _, a := range []string{"sale.void_line", "product.create", "product.update", "product.delete",
		"inventory.root.create", "inventory.import", "gl_code.delete", "member.role",
		"member.permissions", "member.account", "member.created", "member.contact"} {
		k, ok := feed.AuditKind(a)
		if !ok {
			t.Errorf("audit action %s has no kind", a)
			continue
		}
		if _, in := feed.Kinds[k]; !in {
			t.Errorf("audit action %s maps to %s, which is not in the catalog", a, k)
		}
	}
	for _, a := range []string{"sale.record", "sale.bill_accounts", "unknown.thing"} {
		if _, ok := feed.AuditKind(a); ok {
			t.Errorf("audit action %s must have no kind", a)
		}
	}
}

func TestActor(t *testing.T) {
	m := uuid.New()
	if k, id, n := feed.Actor("admin", m, "", "a@x.test"); k != feed.ActorStaff || id == nil || *id != m || n != "a@x.test" {
		t.Fatalf("admin: %s %v %s", k, id, n)
	}
	// A super user with no admin grant in the town acts as a resident, with his real name.
	if k, id, n := feed.Actor("", uuid.Nil, "Root", "r@x.test"); k != feed.ActorResident || id != nil || n != "Root" {
		t.Fatalf("super user without a grant: %s %v %s", k, id, n)
	}
	if k, _, _ := feed.Actor("user", m, "Jane", ""); k != feed.ActorResident {
		t.Fatalf("user: %s", k)
	}
}

// TestRecord writes rows through Record (DB-backed): an unknown kind is refused, names are
// filled from the membership, a super-admin keeps a nil id and the given name, and the
// system actor is named "System".
func TestRecord(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatalf("migrations: %v", err)
	}
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer superPool.Close()

	var tid, other, ident, member uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('feed-a','A') RETURNING id`).Scan(&tid); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug,name) VALUES ('feed-b','B') RETURNING id`).Scan(&other); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO identities (email,status,display_name) VALUES ('jane@feed.test','active','Jane Doe') RETURNING id`).Scan(&ident); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO users (tenant_id,identity_id,email,role,status) VALUES ($1,$2,'jane@feed.test','user','active') RETURNING id`, tid, ident).Scan(&member); err != nil {
		t.Fatal(err)
	}
	var ident2, member2 uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO identities (email,status) VALUES ('ann@feed.test','active') RETURNING id`).Scan(&ident2); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO users (tenant_id,identity_id,email,role,status) VALUES ($1,$2,'ann@feed.test','admin','active') RETURNING id`, tid, ident2).Scan(&member2); err != nil {
		t.Fatal(err)
	}

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	defer appPool.Close()
	store := db.NewStore(appPool)

	record := func(e feed.Event) error {
		return store.WithTenantTx(ctx, tid, func(q *gen.Queries) error { return feed.Record(ctx, q, tid, e) })
	}
	// A bad row is DROPPED, never an error: the action still commits. The hook is told.
	var dropped []string
	prev := feed.OnDrop(func(kind string, err error) { dropped = append(dropped, kind+": "+err.Error()) })
	for _, bad := range []feed.Event{
		{Kind: "nope.never", ActorKind: feed.ActorSystem, Summary: "x"},
		{Kind: "sale.recorded", ActorKind: "robot", Summary: "x"},
		{Kind: "sale.recorded", ActorKind: feed.ActorStaff},
		// An actor of another municipality breaks the composite FK: the insert fails inside
		// the savepoint, and the transaction stays usable.
		{Kind: "sale.recorded", ActorKind: feed.ActorStaff, ActorUserID: &ident, ActorName: "x", Summary: "x"},
	} {
		// The action: a row in the same tx, written AFTER the failed feed write.
		err := store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
			if e := feed.Record(ctx, q, tid, bad); e != nil {
				return e
			}
			_, e := q.FeedMemberName(ctx, member) // the tx is not aborted
			return e
		})
		if err != nil {
			t.Fatalf("a bad feed row (%s) must not fail the action: %v", bad.Kind, err)
		}
	}
	feed.OnDrop(prev)
	if len(dropped) != 4 || !strings.Contains(dropped[0], "unknown kind") || !strings.Contains(dropped[1], "bad actor kind") ||
		!strings.Contains(dropped[2], "no summary") || !strings.Contains(dropped[3], "feed: record sale.recorded") {
		t.Fatalf("dropped: %q", dropped)
	}
	// A member actor and subject: both names filled (display name, else email).
	if err := record(feed.Event{Kind: "message.from_staff", ActorKind: feed.ActorStaff, ActorUserID: &member2,
		SubjectUserID: &member, Summary: "Ann sent a message", Detail: map[string]any{"n": 1}}); err != nil {
		t.Fatalf("member: %v", err)
	}
	// A super-admin with no membership: nil id, the given name.
	if err := record(feed.Event{Kind: "setup.municipality", ActorKind: feed.ActorStaff, ActorName: "Root Admin", Summary: "Changed the branding"}); err != nil {
		t.Fatalf("super-admin: %v", err)
	}
	// The system.
	if err := record(feed.Event{Kind: "system.expiry_sweep", ActorKind: feed.ActorSystem, Summary: "Expired 2 permits"}); err != nil {
		t.Fatalf("system: %v", err)
	}
	// RecordNow writes in its own transaction; a bad kind is logged, not returned.
	svc := feed.NewService(store)
	svc.RecordNow(ctx, tid, feed.Event{Kind: "person.signed_in", ActorKind: feed.ActorResident, ActorUserID: &member, Summary: "Jane Doe signed in"})
	prev = feed.OnDrop(func(string, error) {})
	svc.RecordNow(ctx, tid, feed.Event{Kind: "nope.never", ActorKind: feed.ActorSystem, Summary: "x"})
	feed.OnDrop(prev)

	type row struct {
		kind, category, prominence, actorName, subjectName, detail string
		actorSet                                                   bool
	}
	var rows []row
	err = store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		got, e := q.ListActivityOldest(ctx, gen.ListActivityOldestParams{IncludeMinor: true, RowLimit: 50})
		for _, g := range got {
			rows = append(rows, row{g.Kind, g.Category, g.Prominence, g.ActorName, g.SubjectName, string(g.Detail), g.ActorUserID.Valid})
		}
		return e
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 4 {
		t.Fatalf("want 4 rows, got %+v", rows)
	}
	if r := rows[0]; r.kind != "message.from_staff" || r.category != "messages" || r.prominence != "major" ||
		r.actorName != "ann@feed.test" || r.subjectName != "Jane Doe" || !r.actorSet || !strings.Contains(r.detail, `"n": 1`) {
		t.Fatalf("member row: %+v", r)
	}
	if r := rows[1]; r.actorName != "Root Admin" || r.actorSet || r.category != "setup" {
		t.Fatalf("super-admin row: %+v", r)
	}
	if r := rows[2]; r.actorName != "System" || r.prominence != "minor" || r.category != "system" {
		t.Fatalf("system row: %+v", r)
	}
	if r := rows[3]; r.kind != "person.signed_in" || r.actorName != "Jane Doe" || r.prominence != "minor" {
		t.Fatalf("sign-in row: %+v", r)
	}

	// MemberAndName: a member here gives the id and the name in one read; an id that is not a
	// member here gives nil and the fallback.
	err = store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		id, name, e := feed.MemberAndName(ctx, q, &member, "x")
		if e != nil || id == nil || *id != member || name != "Jane Doe" {
			t.Fatalf("member: %v %q %v", id, name, e)
		}
		id, name, e = feed.MemberAndName(ctx, q, &ident, "fallback")
		if e != nil || id != nil || name != "fallback" {
			t.Fatalf("not a member: %v %q %v", id, name, e)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	// The other municipality sees none of them.
	var n int
	err = store.WithTenantTx(ctx, other, func(q *gen.Queries) error {
		got, e := q.ListActivityNewest(ctx, gen.ListActivityNewestParams{IncludeMinor: true, RowLimit: 50})
		n = len(got)
		return e
	})
	if err != nil || n != 0 {
		t.Fatalf("other tenant sees %d rows (%v)", n, err)
	}
	// A member of the other municipality cannot be named as the actor (composite FK).
	var otherIdent, otherMember uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO identities (email,status) VALUES ('bob@feed.test','active') RETURNING id`).Scan(&otherIdent); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO users (tenant_id,identity_id,email,role,status) VALUES ($1,$2,'bob@feed.test','user','active') RETURNING id`, other, otherIdent).Scan(&otherMember); err != nil {
		t.Fatal(err)
	}
	// The FK refuses the row; the row is dropped and the hook is told.
	var fkDrops int
	prev = feed.OnDrop(func(string, error) { fkDrops++ })
	if err := record(feed.Event{Kind: "person.signed_in", ActorKind: feed.ActorResident, ActorUserID: &otherMember, ActorName: "Bob", Summary: "Bob signed in"}); err != nil {
		t.Fatalf("a refused row must be dropped, not returned: %v", err)
	}
	feed.OnDrop(prev)
	if fkDrops != 1 {
		t.Fatalf("a member of another municipality must be refused by the FK (drops %d)", fkDrops)
	}

	// Text that is not valid UTF-8 (a cut rune, a NUL byte) is cleaned, not refused.
	if err := record(feed.Event{Kind: "setup.harbor", ActorKind: feed.ActorSystem, ActorName: "Sys\xc3", Summary: "Moved \xc3 the pin\x00"}); err != nil {
		t.Fatalf("invalid UTF-8: %v", err)
	}
	var summary, actor string
	err = store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		got, e := q.ListActivityNewest(ctx, gen.ListActivityNewestParams{IncludeMinor: true, RowLimit: 1})
		if e == nil && len(got) == 1 {
			summary, actor = got[0].Summary, got[0].ActorName
		}
		return e
	})
	if err != nil || summary != "Moved \uFFFD the pin" || actor != "Sys\uFFFD" {
		t.Fatalf("cleaned row: %q %q (%v)", summary, actor, err)
	}
}

func TestPersonName(t *testing.T) {
	for _, tt := range []struct{ n, e, p, want string }{
		{"Ann", "a@x.test", "+15085550142", "Ann"},
		{" ", "a@x.test", "+15085550142", "a@x.test"},
		{"", "", "+15085550142", "+15085550142"},
		{"", "", "", ""},
	} {
		if got := feed.PersonName(tt.n, tt.e, tt.p); got != tt.want {
			t.Errorf("PersonName(%q,%q,%q) = %q, want %q", tt.n, tt.e, tt.p, got, tt.want)
		}
	}
}
