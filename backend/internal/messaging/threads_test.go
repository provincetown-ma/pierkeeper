package messaging_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/messaging"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

func seedThreadFixture(t *testing.T) (context.Context, *pgxpool.Pool, *messaging.Service, uuid.UUID, uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	superDSN := testutil.MigratedPostgis(t)
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(superPool.Close)

	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)

	store := db.NewStore(appPool)
	svc := messaging.NewService(store, nil, func(slug string) string { return "https://pierkeeper.com/" + slug })

	var tidA, tidB uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('msg-a', 'Msg A') RETURNING id`).Scan(&tidA); err != nil {
		t.Fatal(err)
	}
	if err := superPool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('msg-b', 'Msg B') RETURNING id`).Scan(&tidB); err != nil {
		t.Fatal(err)
	}
	return ctx, superPool, svc, tidA, tidB
}

func seedMember(ctx context.Context, t *testing.T, pool *pgxpool.Pool, tid uuid.UUID, email, displayName, role string) (uuid.UUID, uuid.UUID) {
	t.Helper()
	var identID, userID uuid.UUID
	if err := pool.QueryRow(ctx, `INSERT INTO identities (email, status, display_name) VALUES ($1, 'active', $2) RETURNING id`, email, displayName).Scan(&identID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO users (tenant_id, identity_id, email, role, status) VALUES ($1, $2, $3, $4, 'active') RETURNING id`, tid, identID, email, role).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	return userID, identID
}

func TestPersonThreads(t *testing.T) {
	t.Parallel()
	ctx, pool, svc, tidA, tidB := seedThreadFixture(t)

	adminID, adminIdent := seedMember(ctx, t, pool, tidA, "boss@town.test", "", "admin")
	personID, personIdent := seedMember(ctx, t, pool, tidA, "alice@boater.test", "Alice Boat", "user")
	blockedID, _ := seedMember(ctx, t, pool, tidA, "blocked@boater.test", "Blocked Bob", "user")
	if _, err := pool.Exec(ctx, `UPDATE users SET status = 'deactivated' WHERE id = $1`, blockedID); err != nil {
		t.Fatal(err)
	}
	otherPersonID, _ := seedMember(ctx, t, pool, tidB, "other@town.test", "Other Person", "user")

	staff := messaging.Sender{MemberID: &adminID, IdentityID: &adminIdent, Email: "boss@town.test"}

	// Refuses empty message and blocked recipient.
	if _, err := svc.SendPersonMessageFromStaff(ctx, tidA, staff, personID, "   ", false); !errors.Is(err, messaging.ErrThreadMessageEmpty) {
		t.Fatalf("empty body: %v", err)
	}
	if _, err := svc.SendPersonMessageFromStaff(ctx, tidA, staff, blockedID, "Hello", false); !errors.Is(err, messaging.ErrThreadRecipientBlocked) {
		t.Fatalf("blocked recipient: %v", err)
	}
	// Cross-tenant person is not visible inside tidA.
	if _, err := svc.SendPersonMessageFromStaff(ctx, tidA, staff, otherPersonID, "Hello", false); !errors.Is(err, messaging.ErrThreadRecipientFound) {
		t.Fatalf("cross-tenant recipient: %v", err)
	}

	// Staff sends a message asking for a reply.
	msg, err := svc.SendPersonMessageFromStaff(ctx, tidA, staff, personID, "Please send your certificate.", true)
	if err != nil {
		t.Fatalf("send person message: %v", err)
	}
	if msg.AuthorName != "boss@town.test" || !msg.AsksReply {
		t.Fatalf("unexpected staff msg: %+v", msg)
	}

	// Person view redacts staff email and internal user ID; unread is true until marked read.
	pth, err := svc.PersonThreadForPerson(ctx, tidA, personID)
	if err != nil {
		t.Fatalf("person thread: %v", err)
	}
	if !pth.AwaitingPerson || len(pth.Messages) != 1 || !pth.Messages[0].Unread {
		t.Fatalf("unexpected person thread: %+v", pth)
	}
	if pth.Messages[0].AuthorName != "The harbormaster" || pth.Messages[0].AuthorUserID != nil || pth.Messages[0].AuthorIdentityID != nil {
		t.Fatalf("staff identity leaked to person: %+v", pth.Messages[0])
	}

	// Person replies: awaiting_person clears and admin sees unread.
	if _, err := svc.ReplyPersonMessageFromPerson(ctx, tidA, personID, &personIdent, "Uploaded now."); err != nil {
		t.Fatalf("person reply: %v", err)
	}
	ath, err := svc.PersonThreadForAdmin(ctx, tidA, &adminID, personID)
	if err != nil {
		t.Fatalf("admin thread: %v", err)
	}
	if ath.AwaitingPerson || len(ath.Messages) != 2 || ath.Messages[0].Unread || !ath.Messages[1].Unread {
		t.Fatalf("unexpected admin person thread: %+v", ath)
	}
	if err := svc.MarkPersonThreadRead(ctx, tidA, adminID, personID); err != nil {
		t.Fatalf("mark read: %v", err)
	}
	ath, _ = svc.PersonThreadForAdmin(ctx, tidA, &adminID, personID)
	if ath.Messages[1].Unread {
		t.Fatal("expected message to be marked read")
	}

	// Cross-tenant read returns not found.
	if _, err := svc.PersonThreadForAdmin(ctx, tidB, nil, personID); !errors.Is(err, messaging.ErrThreadRecipientFound) {
		t.Fatalf("expected cross-tenant PersonThreadForAdmin to refuse, got %v", err)
	}
}

func TestMooringThreadsHandoffIsolationAndAdminVisibility(t *testing.T) {
	t.Parallel()
	ctx, pool, svc, tidA, tidB := seedThreadFixture(t)

	adminID, adminIdent := seedMember(ctx, t, pool, tidA, "hm@town.test", "Harbormaster Jane", "admin")
	holderA, identA := seedMember(ctx, t, pool, tidA, "holderA@town.test", "Holder A", "user")
	holderB, identB := seedMember(ctx, t, pool, tidA, "holderB@town.test", "Holder B", "user")
	stranger, identS := seedMember(ctx, t, pool, tidA, "stranger@town.test", "Stranger", "user")

	var mooringID, emptyMooringID, glID, ptID uuid.UUID
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(pool.QueryRow(ctx, `INSERT INTO moorings (tenant_id, geom, status, owner_user_id, label)
		VALUES ($1, ST_SetSRID(ST_MakePoint(-70.18, 42.05), 4326), 'assigned', $2, 'M-42') RETURNING id`, tidA, holderA).Scan(&mooringID))
	must(pool.QueryRow(ctx, `INSERT INTO moorings (tenant_id, geom, status, label)
		VALUES ($1, ST_SetSRID(ST_MakePoint(-70.19, 42.05), 4326), 'available', 'M-EMPTY') RETURNING id`, tidA).Scan(&emptyMooringID))
	must(pool.QueryRow(ctx, `INSERT INTO gl_codes (tenant_id, code) VALUES ($1, '4100') RETURNING id`, tidA).Scan(&glID))
	must(pool.QueryRow(ctx, `INSERT INTO permit_types (tenant_id, name, slug, price_cents, gl_code_id, spatial_mode)
		VALUES ($1, 'Mooring', 'mooring', 1000, $2, 'mooring') RETURNING id`, tidA, glID).Scan(&ptID))

	staff := messaging.Sender{MemberID: &adminID, IdentityID: &adminIdent, Email: "hm@town.test"}

	// Unassigned mooring with nil explicit recipient asks staff to choose.
	if _, _, err := svc.SendMooringMessageFromStaff(ctx, tidA, staff, emptyMooringID, nil, "Who owns this?", false); !errors.Is(err, messaging.ErrMooringHolderRequired) {
		t.Fatalf("expected ErrMooringHolderRequired, got %v", err)
	}

	// Ambiguous mooring (owner_user_id = holderA AND active permit for holderB) asks staff to choose.
	var conflictingPermitID uuid.UUID
	must(pool.QueryRow(ctx, `INSERT INTO permits (tenant_id, permit_type_id, holder_user_id, mooring_id, permit_number, status)
		VALUES ($1, $2, $3, $4, 'P-CONFLICT', 'active') RETURNING id`, tidA, ptID, holderB, mooringID).Scan(&conflictingPermitID))
	if _, _, err := svc.SendMooringMessageFromStaff(ctx, tidA, staff, mooringID, nil, "Ambiguous", false); !errors.Is(err, messaging.ErrMooringHolderAmbiguous) {
		t.Fatalf("expected ErrMooringHolderAmbiguous, got %v", err)
	}
	must(func() error { _, e := pool.Exec(ctx, `DELETE FROM permits WHERE id = $1`, conflictingPermitID); return e }())

	// Tenure 1: Staff and Holder A exchange messages on mooring M-42.
	_, mA1, err := svc.SendMooringMessageFromStaff(ctx, tidA, staff, mooringID, nil, "Holder A: inspect your pennant.", true)
	must(err)
	if mA1.AuthorName != "Harbormaster Jane" {
		t.Fatalf("staff author: %+v", mA1)
	}
	_, err = svc.ReplyMooringMessageFromHolder(ctx, tidA, mooringID, holderA, &identA, "Holder A: replaced pennant yesterday.")
	must(err)

	// Record a physical history row on activity_feed for mooring M-42 during Holder A's tenure.
	feedSvc := feed.NewService(db.NewStore(pool))
	feedSvc.RecordNow(ctx, tidA, feed.Event{
		Kind: "setup.harbor", ActorKind: feed.ActorStaff, ActorUserID: &adminID,
		MooringID: &mooringID, Summary: "Mooring M-42 set in service (500 lb mushroom)", Link: "/admin/harbor",
	})

	// Handoff: Mooring M-42 moves from Holder A to Holder B.
	must(func() error {
		_, e := pool.Exec(ctx, `UPDATE moorings SET owner_user_id = $1 WHERE id = $2`, holderB, mooringID)
		return e
	}())

	// CRITICAL INVARIANT: Holder B must NEVER see Holder A's staff/holder messages!
	thB, err := svc.MooringThreadForHolder(ctx, tidA, mooringID, holderB)
	must(err)
	if thB.ID != nil || len(thB.Messages) != 0 {
		t.Fatalf("handoff leak: Holder B saw %d messages from prior tenure: %+v", len(thB.Messages), thB.Messages)
	}

	// Former Holder A can no longer reply after handoff; stranger cannot reply either.
	if _, err := svc.ReplyMooringMessageFromHolder(ctx, tidA, mooringID, holderA, &identA, "Still mine?"); !errors.Is(err, messaging.ErrNotMooringHolder) {
		t.Fatalf("expected ErrNotMooringHolder for former Holder A, got %v", err)
	}
	if _, err := svc.ReplyMooringMessageFromHolder(ctx, tidA, mooringID, stranger, &identS, "Random"); !errors.Is(err, messaging.ErrNotMooringHolder) {
		t.Fatalf("expected ErrNotMooringHolder for stranger, got %v", err)
	}

	// Staff sends a message to Holder B (resolved automatically from new owner_user_id).
	_, mB1, err := svc.SendMooringMessageFromStaff(ctx, tidA, staff, mooringID, nil, "Holder B: welcome to M-42.", true)
	must(err)
	if mB1.Body != "Holder B: welcome to M-42." {
		t.Fatalf("unexpected msg B: %+v", mB1)
	}
	_, err = svc.ReplyMooringMessageFromHolder(ctx, tidA, mooringID, holderB, &identB, "Holder B: thank you!")
	must(err)

	// Holder B sees ONLY Holder B's 2 messages, with staff email/ID redacted.
	thB, err = svc.MooringThreadForHolder(ctx, tidA, mooringID, holderB)
	must(err)
	if len(thB.Messages) != 2 {
		t.Fatalf("Holder B expected 2 messages, got %d", len(thB.Messages))
	}
	for _, m := range thB.Messages {
		if m.Body == "Holder A: inspect your pennant." || m.Body == "Holder A: replaced pennant yesterday." {
			t.Fatalf("handoff leak: Holder B saw Holder A message %q", m.Body)
		}
		if m.AuthorRole == messaging.ThreadAuthorStaff && m.AuthorUserID != nil {
			t.Fatalf("staff AuthorUserID leaked to holder: %+v", m)
		}
	}

	// Holder A still sees ONLY Holder A's 2 messages (never Holder B's).
	thA, err := svc.MooringThreadForHolder(ctx, tidA, mooringID, holderA)
	must(err)
	if len(thA.Messages) != 2 {
		t.Fatalf("Holder A expected 2 messages, got %d", len(thA.Messages))
	}
	for _, m := range thA.Messages {
		if m.Body == "Holder B: welcome to M-42." || m.Body == "Holder B: thank you!" {
			t.Fatalf("reverse leak: Holder A saw Holder B message %q", m.Body)
		}
	}

	// Town Admin sees ALL tenure threads and ALL messages for mooring M-42, plus physical history in activity_feed.
	adminThreads, err := svc.ListMooringThreadsForAdmin(ctx, tidA, &adminID, mooringID)
	must(err)
	if len(adminThreads) != 2 {
		t.Fatalf("Admin expected 2 tenure threads for M-42, got %d", len(adminThreads))
	}
	totalAdminMsgs := len(adminThreads[0].Messages) + len(adminThreads[1].Messages)
	if totalAdminMsgs != 4 {
		t.Fatalf("Admin expected 4 total messages across tenures, got %d", totalAdminMsgs)
	}

	feedPage, err := feedSvc.List(ctx, tidA, feed.Filter{Mooring: &mooringID, IncludeMinor: true})
	must(err)
	if len(feedPage.Items) < 5 {
		t.Fatalf("expected physical history + 4 message rows in activity_feed for mooring M-42, got %d", len(feedPage.Items))
	}

	// Cross-tenant RLS isolation: tidB cannot read tidA's mooring threads.
	if _, err := svc.ListMooringThreadsForAdmin(ctx, tidB, nil, mooringID); !errors.Is(err, messaging.ErrMooringNotFound) {
		t.Fatalf("expected ErrMooringNotFound across tenant boundary, got %v", err)
	}
	if _, err := svc.MooringThreadForHolder(ctx, tidB, mooringID, holderB); !errors.Is(err, messaging.ErrMooringNotFound) {
		t.Fatalf("expected ErrMooringNotFound for holder across tenant boundary, got %v", err)
	}
}
