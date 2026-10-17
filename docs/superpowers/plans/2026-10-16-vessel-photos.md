# Vessel photos, the vessel page and vessel removal — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person uploads photos of their vessel and picks a profile photo that shows wherever the vessel is listed; the harbormaster adds photos too (shared with the owner or not); removing a vessel hides it from the owner but not from the harbormaster.

**Architecture:** Migration 0084 adds `vessel_photos` (global, non-RLS, like `vessels`) plus `vessels.removed_at` and `vessels.hero_photo_id`. `internal/vessels/photos.go` holds the photo service (one visibility rule in SQL and Go); `internal/vessels/image.go` makes the thumbnail. Owner routes are identity-scoped; harbormaster routes go through the usage-link. Multipart upload and image streaming are hand-mounted chi handlers (the documents precedent); every JSON route is strict-gen from OpenAPI. The web gets `web/src/vessels/` (`VesselAvatar`, `VesselPhotos`, `VesselPage` in two modes) and the two list pages link into it.

**Tech Stack:** Go 1.2x (chi, pgx, sqlc, `golang.org/x/image/draw` + `/webp`, stdlib `image/jpeg`, `image/png`), PostgreSQL, OpenAPI → oapi-codegen + openapi-typescript, React + Vite + Tailwind, Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-10-16-vessel-photos-design.md`. Read it first. Read CLAUDE.md conventions #1, #9, #11, #15, #17, #18, #20, #21 and the "Vessels" and "Live activity feed" sections.

**House rules that bite here**
- OpenAPI first, then `make generate` (regenerates Go `internal/api/gen.go` and TS `packages/core/src/generated/schema.ts`). sqlc: write SQL in `backend/queries/`, run `cd backend && sqlc generate`.
- Write in Simplified Technical English (short sentences, active voice) in code comments and commit messages.
- A refusal is an `ErrorResponse {message, field}` (convention #9). Hand-mounted handlers use `writeAPIError(w, status, message)` from `router.go`.
- Every harbormaster mutation writes `admin_audit_log` (convention #11) and a feed row (convention #21). A new feed kind must be written by an e2e test or the coverage test fails.
- Commit after every task. Do not push until the final task.

**Test commands**
- Backend: `cd backend && go test ./internal/vessels/ ./internal/db/ -timeout 600s` (fast) and `cd backend && go test ./internal/api/ -run 'TestVesselPhotos|TestVesselsE2E|TestAdminVesselsE2E|TestActivityFeedE2E' -timeout 1500s`. Integration tests need Docker or `HARBOR_TEST_DATABASE_URL`; see CLAUDE.md "Local development".
- Web: `pnpm --filter web test -- <file>`; full gate `pnpm --filter web test && pnpm --filter web build`.

---

## File map

| File | Responsibility |
|---|---|
| `backend/migrations/0084_vessel_photos.{up,down}.sql` | the table, `removed_at`, `hero_photo_id`; down refuses with data |
| `backend/internal/db/migrate_vessel_photos_test.go` | 0084 up, CHECKs, down, refusal |
| `backend/queries/vessel_photos.sql` | every photo query + `VesselUsedAtTenant` + `SetVesselHero` + `RemoveVessel` |
| `backend/queries/vessels.sql` | the vessel reads gain `hero_photo_id`, `removed_at`, (tenant list) `owner_member_id`; owner reads exclude removed |
| `backend/internal/vessels/service.go` | DTO fields, `ErrRemoved`, `Get` on the unscoped read, `Delete` → soft remove, `GetForTenant` |
| `backend/internal/vessels/image.go` + `image_test.go` | `exifOrientation`, `orient`, `Thumbnail`, `decodeBounded` (pure) |
| `backend/internal/vessels/photos.go` + `photos_test.go` | `Photo` DTO, `photoVisibleTo`, owner ops, harbormaster ops (audit + feed) |
| `backend/internal/feed/kinds.go` | five new kinds |
| `openapi/openapi.yaml` | `VesselPhoto`, `VesselPhotoUpdate`, `VesselHeroInput`; new JSON routes; schema additions |
| `backend/internal/api/vessel_photo_handlers.go` | strict-gen JSON handlers + the hand-mounted upload/image handlers |
| `backend/internal/api/vessel_handlers.go` | mappers carry the new fields; `DeleteVessel` keeps its feed row |
| `backend/internal/api/application_handlers.go` | `toAPIVesselDetail` carries `heroPhotoId`/`removedAt` |
| `backend/internal/applications/detail.go` | `VesselDetail` gains the two fields |
| `backend/internal/api/router.go` | the routes |
| `backend/internal/api/vessel_photos_e2e_test.go` | the walk-through |
| `backend/internal/api/vessels_e2e_test.go` | the removed-vessel contract |
| `backend/internal/webui/embed.go` | two routeTable rows |
| `web/src/vessels/photoUrl.ts` + `.test.ts` | pure URL helper |
| `web/src/vessels/VesselAvatar.tsx` | THE vessel picture |
| `web/src/vessels/VesselPhotos.tsx` | the gallery, both modes |
| `web/src/vessels/VesselPage.tsx` + two tests | the page, both modes |
| `web/src/vessels/filterVessels.ts` + `.test.ts` | the admin list search |
| `web/src/people/VesselCard.tsx` | avatar, Open link, Removed badge |
| `web/src/account/VesselForm.tsx` | passes `config`; `onSaved` returns the vessel (already does) |
| `web/src/pages/MyVessels.tsx`, `AdminVessels.tsx` + tests | rows link to the page |
| `web/src/people/PersonPage.tsx`, `web/src/record/PermitRecord.tsx` | pass `mode` to `VesselCard` |
| `web/src/App.tsx` | two routes |
| `CLAUDE.md` | the new section |

---

### Task 1: Migration 0084

**Files:**
- Create: `backend/migrations/0084_vessel_photos.up.sql`, `backend/migrations/0084_vessel_photos.down.sql`
- Modify: `backend/sqlc.yaml` (add the up file after 0083)
- Test: `backend/internal/db/migrate_vessel_photos_test.go`

- [ ] **Step 1: Write the failing migration test**

Copy the shape of `backend/internal/db/migrate_message_reads_test.go` (it uses `depthMigrator`). Write:

```go
package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestVesselPhotosMigration applies 0084 and checks the table, the two vessel columns, the
// CHECKs, and that the down migration round-trips but refuses to drop data.
func TestVesselPhotosMigration(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	m, closeM := depthMigrator(t, superDSN)
	defer closeM()
	if err := m.Migrate(84); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 84: %v", err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	var rls bool
	if err := pool.QueryRow(ctx, `SELECT relrowsecurity FROM pg_class WHERE relname='vessel_photos'`).Scan(&rls); err != nil {
		t.Fatalf("vessel_photos missing: %v", err)
	}
	if rls {
		t.Fatal("vessel_photos is global: it must not have RLS")
	}
	for _, col := range []string{"removed_at", "hero_photo_id"} {
		var ok bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='vessels' AND column_name=$1)`, col).Scan(&ok); err != nil || !ok {
			t.Fatalf("vessels.%s missing", col)
		}
	}

	// Fixture: a tenant, an identity, a vessel type and a vessel.
	var tid, iid, vtid, vid string
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(pool.QueryRow(ctx, `INSERT INTO tenants (slug, name) VALUES ('t84','T84') RETURNING id::text`).Scan(&tid))
	must(pool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('v84@x.test','active') RETURNING id::text`).Scan(&iid))
	must(pool.QueryRow(ctx, `INSERT INTO vessel_types (tenant_id, name, slug) VALUES ($1,'Kayak','kayak') RETURNING id::text`, tid).Scan(&vtid))
	must(pool.QueryRow(ctx, `INSERT INTO vessels (identity_id, origin_tenant_id, vessel_type_id, vessel_type_name, vessel_type_slug, name, length_ft)
		VALUES ($1,$2,$3,'Kayak','kayak','Yak',12) RETURNING id::text`, iid, tid, vtid).Scan(&vid))

	// The CHECKs: an owner photo with a tenant, a harbormaster photo without one.
	if _, err := pool.Exec(ctx, `INSERT INTO vessel_photos (vessel_id, source, tenant_id, storage_key, thumb_storage_key, content_type, size_bytes, width, height)
		VALUES ($1,'owner',$2,'k','t','image/jpeg',1,1,1)`, vid, tid); err == nil {
		t.Fatal("an owner photo must not carry a tenant")
	}
	if _, err := pool.Exec(ctx, `INSERT INTO vessel_photos (vessel_id, source, storage_key, thumb_storage_key, content_type, size_bytes, width, height)
		VALUES ($1,'harbormaster','k','t','image/jpeg',1,1,1)`, vid); err == nil {
		t.Fatal("a harbormaster photo must carry a tenant")
	}
	var pid string
	must(pool.QueryRow(ctx, `INSERT INTO vessel_photos (vessel_id, source, uploader_identity_id, storage_key, thumb_storage_key, content_type, size_bytes, width, height)
		VALUES ($1,'owner',$2,'k','t','image/jpeg',1,1,1) RETURNING id::text`, vid, iid).Scan(&pid))
	must(pool.QueryRow(ctx, `UPDATE vessels SET hero_photo_id=$2 WHERE id=$1 RETURNING id::text`, vid, pid).Scan(&vid))

	// Down refuses while a photo exists.
	if err := m.Steps(-1); err == nil {
		t.Fatal("0084 down must refuse while a photo exists")
	}
	_ = m.Force(84)
	must(pool.QueryRow(ctx, `DELETE FROM vessel_photos RETURNING vessel_id::text`).Scan(&pid))
	// Deleting the hero cleared the pointer.
	var hero *string
	must(pool.QueryRow(ctx, `SELECT hero_photo_id::text FROM vessels WHERE id=$1`, vid).Scan(&hero))
	if hero != nil {
		t.Fatal("deleting the hero photo must clear vessels.hero_photo_id")
	}
	must(pool.QueryRow(ctx, `UPDATE vessels SET removed_at=now() WHERE id=$1 RETURNING id::text`, vid).Scan(&vid))
	if err := m.Steps(-1); err == nil {
		t.Fatal("0084 down must refuse while a vessel is removed")
	}
	_ = m.Force(84)
	must(pool.QueryRow(ctx, `UPDATE vessels SET removed_at=NULL WHERE id=$1 RETURNING id::text`, vid).Scan(&vid))
	if err := m.Steps(-1); err != nil {
		t.Fatalf("0084 down: %v", err)
	}
	var exists bool
	must(pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_class WHERE relname='vessel_photos')`).Scan(&exists))
	if exists {
		t.Fatal("down must drop vessel_photos")
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("0084 up again: %v", err)
	}
}
```

If `m.Force` or `m.Steps` on a refused migration leaves the migrator dirty, follow the pattern used in `backend/internal/db/migrate_inventory_test.go` for a refusing down (it forces the version back). Check that test before you write this step.

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/db/ -run TestVesselPhotosMigration -timeout 600s`
Expected: FAIL (migrate to 84: no migration found / table missing).

- [ ] **Step 3: Write the up migration**

`backend/migrations/0084_vessel_photos.up.sql`:

```sql
-- 0084: vessel photos, the profile photo, and vessel removal.
-- vessel_photos is GLOBAL (no tenant_id key, no RLS) like vessels and documents (0053, 0059):
-- a vessel is one record across every municipality. An owner photo has no tenant; a
-- harbormaster photo belongs to the municipality that took it and is shared with the owner or
-- not. Every read is scoped in SQL by that rule (see queries/vessel_photos.sql).
CREATE TABLE vessel_photos (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    vessel_id            uuid NOT NULL REFERENCES vessels(id) ON DELETE CASCADE,
    source               text NOT NULL CHECK (source IN ('owner','harbormaster')),
    tenant_id            uuid REFERENCES tenants(id) ON DELETE CASCADE,
    uploader_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
    uploader_user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
    shared_with_owner    boolean NOT NULL DEFAULT true,
    storage_key          text NOT NULL,
    thumb_storage_key    text NOT NULL,
    content_type         text NOT NULL,
    size_bytes           bigint NOT NULL,
    width                integer NOT NULL,
    height               integer NOT NULL,
    caption              text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 300),
    created_at           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT vessel_photos_source_check CHECK (
        (source = 'owner' AND tenant_id IS NULL AND shared_with_owner)
        OR (source = 'harbormaster' AND tenant_id IS NOT NULL)
    )
);
CREATE INDEX idx_vessel_photos_vessel ON vessel_photos (vessel_id, created_at);

-- The owner removed the vessel from their account. The harbormaster still sees it.
ALTER TABLE vessels ADD COLUMN removed_at timestamptz;
-- The owner's profile photo of the vessel. Deleting the photo clears it.
ALTER TABLE vessels ADD COLUMN hero_photo_id uuid REFERENCES vessel_photos(id) ON DELETE SET NULL;
```

Check how `vessels` declares `updated_at`/ids in 0047/0053 so the FK target types match (`vessels.id` is uuid).

- [ ] **Step 4: Write the down migration**

`backend/migrations/0084_vessel_photos.down.sql`:

```sql
-- Refuse while there is data the down would lose.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM vessel_photos) THEN
    RAISE EXCEPTION '0084 down: vessel_photos has rows; delete them first';
  END IF;
  IF EXISTS (SELECT 1 FROM vessels WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION '0084 down: a vessel is removed (removed_at set); clear it first';
  END IF;
END $$;
ALTER TABLE vessels DROP COLUMN hero_photo_id;
ALTER TABLE vessels DROP COLUMN removed_at;
DROP TABLE vessel_photos;
```

Add `- "migrations/0084_vessel_photos.up.sql"` after the 0083 line in `backend/sqlc.yaml`.

- [ ] **Step 5: Run the test**

Run: `cd backend && go test ./internal/db/ -run TestVesselPhotosMigration -timeout 600s`
Expected: PASS. Then run the whole db package: `go test ./internal/db/ -timeout 900s` (the isolation gate).

- [ ] **Step 6: Commit**

```bash
git add backend/migrations/0084_vessel_photos.up.sql backend/migrations/0084_vessel_photos.down.sql backend/sqlc.yaml backend/internal/db/migrate_vessel_photos_test.go
git commit -m "feat(vessels): migration 0084 — vessel photos, the profile photo, removal

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: Queries + DTOs + soft removal

**Files:**
- Create: `backend/queries/vessel_photos.sql`
- Modify: `backend/queries/vessels.sql`, `backend/internal/vessels/service.go`, `backend/internal/api/vessel_handlers.go`, `backend/internal/applications/detail.go`, `backend/internal/api/application_handlers.go`
- Test: `backend/internal/api/vessels_e2e_test.go`

- [ ] **Step 1: Extend the e2e test for the removed contract**

In `backend/internal/api/vessels_e2e_test.go`, find the DELETE section (the owner deletes a vessel; grep `del("/api/v1/vessels/`). After the owner's 204, add:

```go
	// A removed vessel is a 404 for its owner on every route, and gone from the list.
	if r := user.get("/api/v1/vessels/" + kayakV.Id); r.StatusCode != 404 {
		t.Fatalf("GET removed vessel expected 404, got %d", r.StatusCode)
	}
	if r := user.del("/api/v1/vessels/" + kayakV.Id); r.StatusCode != 404 {
		t.Fatalf("second DELETE expected 404, got %d", r.StatusCode)
	}
	if r := putJSON(user, "/api/v1/vessels/"+kayakV.Id, obj("vesselTypeId", kayak.Id, "name", "Back", "lengthFt", 10, "commercial", false)); r.StatusCode != 404 {
		t.Fatalf("PUT removed vessel expected 404, got %d", r.StatusCode)
	}
	// The row still exists (soft remove).
	var removed bool
	if err := e.superPool.QueryRow(ctx, `SELECT removed_at IS NOT NULL FROM vessels WHERE id=$1`, kayakV.Id).Scan(&removed); err != nil || !removed {
		t.Fatalf("vessel must be soft-removed: %v %v", removed, err)
	}
```

If the test has no `ctx`, add `ctx := context.Background()` and the import. Keep the existing "intruder → 403" assertions as they are.

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/api/ -run TestVesselsE2E -timeout 900s`
Expected: FAIL (GET after delete returns 403, the row is gone).

- [ ] **Step 3: Write the queries**

`backend/queries/vessel_photos.sql`:

```sql
-- Vessel photos are GLOBAL (see migration 0084). ONE visibility rule, in SQL here and in Go
-- (vessels.photoVisibleTo): the owner sees owner photos and shared harbormaster photos; a
-- harbormaster at municipality T sees owner photos and T's own photos. The harbormaster
-- reaches a vessel only through the usage-link (VesselUsedAtTenant).

-- name: VesselUsedAtTenant :one
-- The single-vessel usage-link: the vessel is on an application or a permit here. Run inside
-- WithTenantTx (RLS roots it). Removed vessels count.
SELECT EXISTS (
  SELECT 1 FROM permit_applications pa WHERE pa.vessel_id = $1
  UNION ALL
  SELECT 1 FROM permits pm JOIN permit_applications pa ON pa.id = pm.application_id WHERE pa.vessel_id = $1
) AS used;

-- name: GetVesselForTenant :one
-- The harbormaster's vessel read (after VesselUsedAtTenant). owner_member_id is the owner's
-- membership HERE (RLS returns this municipality's users row), null for a non-member.
SELECT v.id, v.identity_id, v.vessel_type_id, v.vessel_type_name AS type_name, v.name, v.length_ft,
       v.commercial, v.insurance_policy_id, v.field_values, v.created_at, v.hero_photo_id, v.removed_at,
       i.email AS owner_email, i.display_name AS owner_name,
       (SELECT u.id FROM users u WHERE u.identity_id = v.identity_id LIMIT 1) AS owner_member_id
FROM vessels v JOIN identities i ON i.id = v.identity_id
WHERE v.id = $1;

-- name: RemoveVessel :execrows
-- The owner's soft remove. Guarded so a second remove updates 0 rows.
UPDATE vessels SET removed_at = now(), updated_at = now()
WHERE id = $1 AND identity_id = $2 AND removed_at IS NULL;

-- name: SetVesselHero :exec
UPDATE vessels SET hero_photo_id = sqlc.narg(photo_id), updated_at = now() WHERE id = sqlc.arg(id);

-- name: InsertVesselPhoto :one
INSERT INTO vessel_photos (vessel_id, source, tenant_id, uploader_identity_id, uploader_user_id, shared_with_owner,
  storage_key, thumb_storage_key, content_type, size_bytes, width, height, caption)
VALUES (sqlc.arg(vessel_id), sqlc.arg(source), sqlc.narg(tenant_id), sqlc.narg(uploader_identity_id), sqlc.narg(uploader_user_id),
  sqlc.arg(shared_with_owner), sqlc.arg(storage_key), sqlc.arg(thumb_storage_key), sqlc.arg(content_type),
  sqlc.arg(size_bytes), sqlc.arg(width), sqlc.arg(height), sqlc.arg(caption))
RETURNING id, created_at;

-- name: GetVesselPhoto :one
-- Unscoped by viewer: the service applies photoVisibleTo.
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.uploader_identity_id, p.uploader_user_id, p.shared_with_owner,
       p.storage_key, p.thumb_storage_key, p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at,
       t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.id = sqlc.arg(id) AND p.vessel_id = sqlc.arg(vessel_id);

-- name: GetVesselPhotoForTenant :one
-- The same row with the uploader's name; run inside WithTenantTx (RLS yields this
-- municipality's users row, which only this municipality's photos have).
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.uploader_identity_id, p.uploader_user_id, p.shared_with_owner,
       p.storage_key, p.thumb_storage_key, p.content_type, p.size_bytes, p.width, p.height, p.caption, p.created_at,
       t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), u.email, '')::text AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = u.identity_id
WHERE p.id = sqlc.arg(id) AND p.vessel_id = sqlc.arg(vessel_id);

-- name: ListVesselPhotosForOwner :many
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, t.name AS municipality_name
FROM vessel_photos p LEFT JOIN tenants t ON t.id = p.tenant_id
WHERE p.vessel_id = $1 AND (p.source = 'owner' OR p.shared_with_owner)
ORDER BY p.created_at DESC, p.id DESC;

-- name: ListVesselPhotosForTenant :many
-- Run inside WithTenantTx: the uploader name joins this municipality's users row (RLS), which
-- only this municipality's photos have.
SELECT p.id, p.vessel_id, p.source, p.tenant_id, p.shared_with_owner, p.content_type, p.size_bytes,
       p.width, p.height, p.caption, p.created_at, t.name AS municipality_name,
       COALESCE(NULLIF(ui.display_name, ''), u.email) AS uploaded_by_name
FROM vessel_photos p
LEFT JOIN tenants t ON t.id = p.tenant_id
LEFT JOIN users u ON u.id = p.uploader_user_id
LEFT JOIN identities ui ON ui.id = u.identity_id
WHERE p.vessel_id = sqlc.arg(vessel_id) AND (p.source = 'owner' OR p.tenant_id = sqlc.arg(tenant_id))
ORDER BY p.created_at DESC, p.id DESC;

-- name: CountVesselPhotos :one
-- Owner photos (tenant_id null) or one municipality's photos.
SELECT count(*) FROM vessel_photos
WHERE vessel_id = sqlc.arg(vessel_id) AND source = sqlc.arg(source) AND tenant_id IS NOT DISTINCT FROM sqlc.narg(tenant_id);

-- name: UpdateVesselPhoto :execrows
UPDATE vessel_photos SET caption = COALESCE(sqlc.narg(caption), caption),
  shared_with_owner = COALESCE(sqlc.narg(shared_with_owner), shared_with_owner)
WHERE id = sqlc.arg(id);

-- name: DeleteVesselPhoto :one
DELETE FROM vessel_photos WHERE id = $1 RETURNING storage_key, thumb_storage_key;
```

`uploaded_by_name` is nullable in sqlc's eyes (`COALESCE` over LEFT JOIN columns); if sqlc infers it `string`, wrap as `COALESCE(NULLIF(ui.display_name,''), u.email, '')::text`.

In `backend/queries/vessels.sql`:
- `ListVesselsByIdentity`: add `v.hero_photo_id, v.removed_at` to the select and `AND v.removed_at IS NULL` to the WHERE.
- `GetVesselForIdentity`: add `AND v.removed_at IS NULL` and the two columns.
- `GetVessel`, `GetVesselForAdmin`: add the two columns.
- `ListVesselsUsedAtTenat`/`ListVesselsUsedAtTenantForIdentity`: add the two columns; the tenant list also adds `(SELECT u.id FROM users u WHERE u.identity_id = v.identity_id LIMIT 1) AS owner_member_id`. The `DISTINCT` stays valid (the subselect is deterministic per row).
- Delete the `DeleteVessel` query (replaced by `RemoveVessel`).

Run: `cd backend && sqlc generate`. Expected: no error; `internal/db/gen/vessel_photos.sql.go` exists.

- [ ] **Step 4: DTOs + service**

In `backend/internal/vessels/service.go`:

```go
var ErrRemoved = errors.New("the owner removed this vessel")
```

Add to `Vessel`: `HeroPhotoID *uuid.UUID`, `RemovedAt *time.Time`. Find `TenantVessel` (grep `type TenantVessel`) and add the same plus `OwnerMemberID *uuid.UUID`. Update every mapper in the file that builds a `Vessel`/`TenantVessel` from a row (ListMine, ListForTenant, ListForUser, Get) to copy `HeroPhotoID: fromPgUUID(r.HeroPhotoID)` and `RemovedAt` (`pgtype.Timestamptz` → `*time.Time`; add a small `fromPgTime` helper beside `fromPgDate` if none exists).

Rewrite `Get`:

```go
// Get reads one of the identity's vessels. A different owner → ErrNotOwner (403; "unknown"
// and "someone else's" are the same answer, so ids never leak). A vessel the owner removed →
// ErrRemoved (404). Delete and the photo routes go through Get first.
func (s *Service) Get(ctx context.Context, identityID, id uuid.UUID) (Vessel, error) {
	r, err := s.store.Queries().GetVessel(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Vessel{}, ErrNotOwner
	}
	if err != nil {
		return Vessel{}, err
	}
	if r.IdentityID != identityID {
		return Vessel{}, ErrNotOwner
	}
	if r.RemovedAt.Valid {
		return Vessel{}, ErrRemoved
	}
	return vesselFromGetRow(r), nil
}
```

(Write `vesselFromGetRow` from the `GetVessel` row: note that row names the type `r.VesselTypeName`, with no `AS type_name` alias, unlike `GetVesselForIdentity`'s `r.TypeName`. The comment on `echoVessel` in `vessel_handlers.go` that says `GetVessel` does not join the type name is stale: correct it. Keep `Update` calling `Get` first if it does, or make it check `removed_at` through `Get`.) Rewrite `Delete`:

```go
// Delete is a soft remove: the vessel leaves the owner's account; every harbormaster read
// still shows it with RemovedAt. 0 rows (already removed) → ErrRemoved.
func (s *Service) Delete(ctx context.Context, identityID, id uuid.UUID) error {
	n, err := s.store.Queries().RemoveVessel(ctx, gen.RemoveVesselParams{ID: id, IdentityID: identityID})
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrRemoved
	}
	return nil
}
```

Add `GetForTenant`:

```go
// GetForTenant is the harbormaster's single-vessel read, through the usage-link. Not used
// here → ErrNotFound (a 404, never a 403: another municipality's vessels do not exist here).
func (s *Service) GetForTenant(ctx context.Context, tid, id uuid.UUID) (TenantVessel, error) {
	var out TenantVessel
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		used, e := q.VesselUsedAtTenant(ctx, pgUUID(id))
		if e != nil {
			return e
		}
		if !used {
			return ErrNotFound
		}
		r, e := q.GetVesselForTenant(ctx, id)
		if e != nil {
			return e
		}
		out = tenantVesselFromRow(r) // map like ListForTenant, plus OwnerMemberID, HeroPhotoID, RemovedAt
		return nil
	})
	return out, err
}
```

Add `ErrNotFound = errors.New("vessel not found")`. Check `VesselUsedAtTenant`'s generated param type (sqlc gives `pgtype.UUID` for a `$1` compared to a nullable column); adjust.

In `backend/internal/api/vessel_handlers.go`: `GetVessel`/`UpdateVessel`/`DeleteVessel` map `vessels.ErrRemoved` → the 404 response (add `case errors.Is(err, vessels.ErrRemoved): return …404Response{}, nil` beside the `ErrNotOwner` case; `DeleteVessel` must also map it from `s.vessels.Delete`). `vesselToAPI` and `adminVesselToAPI` set `HeroPhotoId`, `RemovedAt`, and (admin) `OwnerMemberId`. These fields do not exist in gen.go yet: add them to the OpenAPI schemas now (Task 5 adds the rest):

In `openapi/openapi.yaml`, `Vessel` and `AdminVessel` gain
```yaml
        heroPhotoId: { type: string, format: uuid, nullable: true }
        removedAt: { type: string, format: date-time, nullable: true, description: "set when the owner removed the vessel (harbormaster reads only)" }
```
and `AdminVessel` also `ownerMemberId: { type: string, format: uuid, nullable: true, description: "the owner's membership at this municipality" }`. `VesselDetail` gains the first two. Run `make generate`.

In `backend/internal/applications/detail.go`, `VesselDetail` gains `HeroPhotoID *uuid.UUID` and `RemovedAt *time.Time`, filled where `GetVesselForAdmin` is read (line ~175). In `backend/internal/api/application_handlers.go` `toAPIVesselDetail` copies them.

- [ ] **Step 5: Build and run the tests**

Run: `cd backend && go build ./... && go vet ./internal/vessels/ ./internal/api/` then `go test ./internal/api/ -run 'TestVesselsE2E|TestAdminVesselsE2E' -timeout 900s`.
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A backend openapi packages/core/src/generated
git commit -m "feat(vessels): a removed vessel stays with the harbormaster; photo queries

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: Image helpers (pure)

**Files:**
- Create: `backend/internal/vessels/image.go`, `backend/internal/vessels/image_test.go`

- [ ] **Step 1: Write the failing tests**

```go
package vessels

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"testing"
)

func solid(w, h int, c color.Color) *image.RGBA {
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			im.Set(x, y, c)
		}
	}
	return im
}

// jpegWithOrientation encodes im as a JPEG and inserts an APP1 Exif segment with the
// orientation tag, so the parser is tested on a real JPEG byte stream.
func jpegWithOrientation(t *testing.T, im image.Image, orientation byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, im, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	// A minimal TIFF: big-endian, IFD0 at offset 8 with one entry (0x0112 SHORT 1 value).
	tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0}
	app1 := append([]byte("Exif\x00\x00"), tiff...)
	seg := []byte{0xFF, 0xE1, byte((len(app1) + 2) >> 8), byte(len(app1) + 2)}
	seg = append(seg, app1...)
	out := append([]byte{}, b[:2]...) // SOI
	out = append(out, seg...)
	out = append(out, b[2:]...)
	return out
}

func TestExifOrientation(t *testing.T) {
	im := solid(4, 2, color.White)
	for o := byte(1); o <= 8; o++ {
		if got := exifOrientation(jpegWithOrientation(t, im, o)); got != int(o) {
			t.Fatalf("orientation %d: got %d", o, got)
		}
	}
	var plain bytes.Buffer
	_ = jpeg.Encode(&plain, im, nil)
	if got := exifOrientation(plain.Bytes()); got != 1 {
		t.Fatalf("no exif: got %d, want 1", got)
	}
	if got := exifOrientation([]byte("not a jpeg")); got != 1 {
		t.Fatalf("garbage: got %d, want 1", got)
	}
}

func TestOrientRotates(t *testing.T) {
	im := solid(4, 2, color.White)
	for _, o := range []int{5, 6, 7, 8} {
		if b := orient(im, o).Bounds(); b.Dx() != 2 || b.Dy() != 4 {
			t.Fatalf("orientation %d: got %dx%d, want 2x4", o, b.Dx(), b.Dy())
		}
	}
	for _, o := range []int{1, 2, 3, 4} {
		if b := orient(im, o).Bounds(); b.Dx() != 4 || b.Dy() != 2 {
			t.Fatalf("orientation %d: got %dx%d, want 4x2", o, b.Dx(), b.Dy())
		}
	}
}

func TestThumbnail(t *testing.T) {
	cases := []struct{ w, h, wantW, wantH int }{
		{1600, 1200, 480, 360}, // landscape
		{600, 1800, 160, 480},  // portrait
		{100, 50, 100, 50},     // smaller than the cap: unchanged
	}
	for _, c := range cases {
		var buf bytes.Buffer
		if err := png.Encode(&buf, solid(c.w, c.h, color.Black)); err != nil {
			t.Fatal(err)
		}
		th, err := Thumbnail(buf.Bytes(), "image/png")
		if err != nil {
			t.Fatalf("%dx%d: %v", c.w, c.h, err)
		}
		cfg, _, err := image.DecodeConfig(bytes.NewReader(th.JPEG))
		if err != nil {
			t.Fatalf("thumbnail is not a decodable JPEG: %v", err)
		}
		if cfg.Width != c.wantW || cfg.Height != c.wantH || th.Width != c.w || th.Height != c.h {
			t.Fatalf("%dx%d: thumb %dx%d (want %dx%d), original %dx%d", c.w, c.h, cfg.Width, cfg.Height, c.wantW, c.wantH, th.Width, th.Height)
		}
	}
	// A rotated JPEG reports the ORIENTED original size.
	th, err := Thumbnail(jpegWithOrientation(t, solid(40, 20, color.White), 6), "image/jpeg")
	if err != nil {
		t.Fatal(err)
	}
	if th.Width != 20 || th.Height != 40 {
		t.Fatalf("oriented size: got %dx%d, want 20x40", th.Width, th.Height)
	}
	if _, err := Thumbnail([]byte("nope"), "image/png"); err == nil {
		t.Fatal("garbage must fail")
	}
}

func TestThumbnailTooManyPixels(t *testing.T) {
	// A PNG header that claims 9000x9000 (81 MP) must be refused before a decode. image/png
	// checks the IHDR CRC in DecodeConfig, so the hacked header needs a correct CRC.
	var buf bytes.Buffer
	_ = png.Encode(&buf, solid(1, 1, color.Black))
	b := buf.Bytes()
	// Bytes 8..12 length, 12..16 "IHDR", 16..29 the 13 data bytes, 29..33 the CRC.
	copy(b[16:20], []byte{0, 0, 0x23, 0x28})
	copy(b[20:24], []byte{0, 0, 0x23, 0x28})
	binary.BigEndian.PutUint32(b[29:33], crc32.ChecksumIEEE(b[12:29]))
	if _, err := Thumbnail(b, "image/png"); err != ErrTooManyPixels {
		t.Fatalf("got %v, want ErrTooManyPixels", err)
	}
}
```

- [ ] **Step 2: Run to see them fail**

Run: `cd backend && go test ./internal/vessels/ -run 'TestExif|TestOrient|TestThumbnail' `
Expected: FAIL (undefined: exifOrientation, orient, Thumbnail, ErrTooManyPixels).

- [ ] **Step 3: Implement `image.go`**

```go
package vessels

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/jpeg"
	_ "image/png"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

// ThumbSide is the longest side of a thumbnail, in pixels.
const ThumbSide = 480

// MaxPixels guards the decode: a photo with more pixels is refused before it is decoded.
const MaxPixels = 40_000_000

var ErrTooManyPixels = errors.New("photo has too many pixels")

// Thumb is a generated thumbnail plus the ORIENTED size of the original.
type Thumb struct {
	JPEG          []byte
	Width, Height int
}

// Thumbnail decodes b (JPEG, PNG or WebP), applies a JPEG's EXIF orientation, scales the
// longest side down to ThumbSide (never up) and encodes a JPEG. Pure.
func Thumbnail(b []byte, contentType string) (Thumb, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return Thumb{}, err
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > MaxPixels {
		return Thumb{}, ErrTooManyPixels
	}
	im, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return Thumb{}, err
	}
	if contentType == "image/jpeg" {
		im = orient(im, exifOrientation(b))
	}
	w, h := im.Bounds().Dx(), im.Bounds().Dy()
	tw, th := w, h
	if w > ThumbSide || h > ThumbSide {
		if w >= h {
			tw, th = ThumbSide, max(1, h*ThumbSide/w)
		} else {
			tw, th = max(1, w*ThumbSide/h), ThumbSide
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, tw, th))
	draw.CatmullRom.Scale(dst, dst.Bounds(), im, im.Bounds(), draw.Over, nil)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 85}); err != nil {
		return Thumb{}, err
	}
	return Thumb{JPEG: out.Bytes(), Width: w, Height: h}, nil
}

// orient applies an EXIF orientation (1–8) to im. Orientations 5–8 swap width and height.
func orient(im image.Image, o int) image.Image {
	if o < 2 || o > 8 {
		return im
	}
	b := im.Bounds()
	w, h := b.Dx(), b.Dy()
	var dst *image.RGBA
	if o >= 5 {
		dst = image.NewRGBA(image.Rect(0, 0, h, w))
	} else {
		dst = image.NewRGBA(image.Rect(0, 0, w, h))
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			c := im.At(b.Min.X+x, b.Min.Y+y)
			switch o {
			case 2: // mirror horizontal
				dst.Set(w-1-x, y, c)
			case 3: // rotate 180
				dst.Set(w-1-x, h-1-y, c)
			case 4: // mirror vertical
				dst.Set(x, h-1-y, c)
			case 5: // transpose
				dst.Set(y, x, c)
			case 6: // rotate 90 clockwise
				dst.Set(h-1-y, x, c)
			case 7: // transverse
				dst.Set(h-1-y, w-1-x, c)
			case 8: // rotate 270 clockwise
				dst.Set(y, w-1-x, c)
			}
		}
	}
	return dst
}

// exifOrientation reads the EXIF orientation tag (0x0112) of a JPEG. It walks the JPEG
// segments to APP1 "Exif", then IFD0 of the TIFF header. Anything unexpected → 1 (normal).
func exifOrientation(b []byte) int {
	if len(b) < 4 || b[0] != 0xFF || b[1] != 0xD8 {
		return 1
	}
	i := 2
	for i+4 <= len(b) && b[i] == 0xFF {
		marker := b[i+1]
		if marker == 0xD8 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
			i += 2
			continue
		}
		if marker == 0xDA || marker == 0xD9 { // start of scan / end: no EXIF after this
			return 1
		}
		size := int(binary.BigEndian.Uint16(b[i+2:]))
		if size < 2 || i+2+size > len(b) {
			return 1
		}
		if marker == 0xE1 && size >= 8+6 && bytes.Equal(b[i+4:i+10], []byte("Exif\x00\x00")) {
			return tiffOrientation(b[i+10 : i+2+size])
		}
		i += 2 + size
	}
	return 1
}

// tiffOrientation reads tag 0x0112 from IFD0 of a TIFF block (the EXIF payload).
func tiffOrientation(t []byte) int {
	if len(t) < 8 {
		return 1
	}
	var bo binary.ByteOrder
	switch string(t[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return 1
	}
	if bo.Uint16(t[2:]) != 42 {
		return 1
	}
	ifd := int(bo.Uint32(t[4:]))
	if ifd+2 > len(t) {
		return 1
	}
	n := int(bo.Uint16(t[ifd:]))
	for k := 0; k < n; k++ {
		e := ifd + 2 + k*12
		if e+12 > len(t) {
			return 1
		}
		if bo.Uint16(t[e:]) == 0x0112 && bo.Uint16(t[e+2:]) == 3 {
			v := int(bo.Uint16(t[e+8:]))
			if v >= 1 && v <= 8 {
				return v
			}
			return 1
		}
	}
	return 1
}
```

`max` is a Go 1.21 builtin; check `go.mod`'s `go` directive (it is ≥ 1.21 in this repo; if not, write a two-line helper).

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/vessels/ -run 'TestExif|TestOrient|TestThumbnail' -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/vessels/image.go backend/internal/vessels/image_test.go
git commit -m "feat(vessels): thumbnails with EXIF orientation (pure)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: The photo service + feed kinds

**Files:**
- Create: `backend/internal/vessels/photos.go`, `backend/internal/vessels/photos_test.go`
- Modify: `backend/internal/feed/kinds.go`, `backend/internal/vessels/service.go` (the Service gains a `blob storage.Store`), `backend/cmd/server/main.go` + `backend/internal/api/map_e2e_test.go` (construct with the store; grep `vessels.NewService(`)

- [ ] **Step 1: Write the failing pure test**

`photos_test.go`:

```go
package vessels

import (
	"testing"

	"github.com/google/uuid"
)

func TestPhotoVisibleTo(t *testing.T) {
	ptown, glou := uuid.New(), uuid.New()
	owner := Photo{Source: SourceOwner}
	shared := Photo{Source: SourceHarbormaster, TenantID: &ptown, SharedWithOwner: true}
	private := Photo{Source: SourceHarbormaster, TenantID: &ptown, SharedWithOwner: false}

	if !photoVisibleTo(ViewerOwner(), owner) || !photoVisibleTo(ViewerOwner(), shared) || photoVisibleTo(ViewerOwner(), private) {
		t.Fatal("owner: own and shared yes, private no")
	}
	if !photoVisibleTo(ViewerTenant(ptown), owner) || !photoVisibleTo(ViewerTenant(ptown), shared) || !photoVisibleTo(ViewerTenant(ptown), private) {
		t.Fatal("ptown staff: all three")
	}
	if !photoVisibleTo(ViewerTenant(glou), owner) || photoVisibleTo(ViewerTenant(glou), shared) || photoVisibleTo(ViewerTenant(glou), private) {
		t.Fatal("gloucester staff: only the owner's")
	}
}

func TestPhotoSentences(t *testing.T) {
	if s := photoAddedSentence("Sea Breeze", SourceHarbormaster, false); s != "added a photo of Sea Breeze (not shared with the owner)" {
		t.Fatal(s)
	}
	if s := photoAddedSentence("Sea Breeze", SourceOwner, true); s != "added a photo of Sea Breeze" {
		t.Fatal(s)
	}
	if s := photoSharedSentence("Sea Breeze", true); s != "shared a photo of Sea Breeze with the owner" {
		t.Fatal(s)
	}
	if s := photoSharedSentence("Sea Breeze", false); s != "stopped sharing a photo of Sea Breeze with the owner" {
		t.Fatal(s)
	}
}
```

- [ ] **Step 2: Run to see it fail**

Run: `cd backend && go test ./internal/vessels/ -run 'TestPhoto'`
Expected: FAIL (undefined).

- [ ] **Step 3: Add the feed kinds**

In `backend/internal/feed/kinds.go`, after `"vessel.removed"`:

```go
	"vessel.photo_added":   major(CategoryVessels),
	"vessel.photo_removed": minor(CategoryVessels),
	"vessel.photo_updated": minor(CategoryVessels), // a caption change
	"vessel.photo_shared":  minor(CategoryVessels), // the harbormaster shares or unshares
	"vessel.hero_set":      minor(CategoryVessels), // the owner picks the profile photo
```

- [ ] **Step 4: Implement `photos.go`**

```go
package vessels

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
)

// Photos of a vessel. An owner photo is global; a harbormaster photo belongs to one
// municipality and is shared with the owner or not. ONE visibility rule: photoVisibleTo.

const (
	SourceOwner        = "owner"
	SourceHarbormaster = "harbormaster"
	MaxPhotoBytes      = 20 << 20
	MaxPhotosPerSource = 50
	MaxCaptionLen      = 300
)

var allowedPhotoTypes = map[string]bool{"image/jpeg": true, "image/png": true, "image/webp": true}

var (
	ErrPhotoTooLarge     = errors.New("photo too large")
	ErrPhotoUnsupported  = errors.New("unsupported photo type")
	ErrPhotoNotFound     = errors.New("photo not found")
	ErrPhotoNotYours     = errors.New("not your photo")
	ErrTooManyPhotos     = errors.New("too many photos")
	ErrCaptionTooLong    = errors.New("caption too long")
	ErrHeroNotVisible    = errors.New("that photo is not one the owner can see")
)

// Photo is the read DTO.
type Photo struct {
	ID               uuid.UUID
	VesselID         uuid.UUID
	Source           string
	TenantID         *uuid.UUID
	SharedWithOwner  bool
	ContentType      string
	SizeBytes        int64
	Width, Height    int
	Caption          string
	CreatedAt        time.Time
	MunicipalityName *string // set on a harbormaster photo
	UploadedByName   *string // harbormaster reads only
	IsHero           bool
	storageKey       string
	thumbKey         string
}

// Viewer is who is looking: the owner, or a municipality's staff.
type Viewer struct {
	owner    bool
	tenantID uuid.UUID
}

func ViewerOwner() Viewer            { return Viewer{owner: true} }
func ViewerTenant(t uuid.UUID) Viewer { return Viewer{tenantID: t} }

// photoVisibleTo is THE rule, the same as the two List queries. Pure.
func photoVisibleTo(v Viewer, p Photo) bool {
	if p.Source == SourceOwner {
		return true
	}
	if v.owner {
		return p.SharedWithOwner
	}
	return p.TenantID != nil && *p.TenantID == v.tenantID
}

// Actor is the staff member acting (for the audit row); the feed actor comes from the ctx.
type Actor struct {
	UserID *uuid.UUID
	Email  string
}

// PhotoUpload is one file to add.
type PhotoUpload struct {
	ContentType string
	Data        []byte
	Caption     string
	Shared      bool // harbormaster only
}

func photoAddedSentence(vessel, source string, shared bool) string {
	s := "added a photo of " + vessel
	if source == SourceHarbormaster && !shared {
		s += " (not shared with the owner)"
	}
	return s
}

func photoSharedSentence(vessel string, shared bool) string {
	if shared {
		return "shared a photo of " + vessel + " with the owner"
	}
	return "stopped sharing a photo of " + vessel + " with the owner"
}

func checkUpload(u PhotoUpload) error {
	if int64(len(u.Data)) > MaxPhotoBytes {
		return ErrPhotoTooLarge
	}
	ct := strings.ToLower(strings.TrimSpace(u.ContentType))
	if i := strings.IndexByte(ct, ';'); i >= 0 {
		ct = ct[:i]
	}
	if !allowedPhotoTypes[ct] {
		return ErrPhotoUnsupported
	}
	if len([]rune(u.Caption)) > MaxCaptionLen {
		return ErrCaptionTooLong
	}
	return nil
}

func photoKeys(vesselID, photoID uuid.UUID) (string, string) {
	base := "vessel-photos/" + vesselID.String() + "/" + photoID.String()
	return base, base + ".thumb.jpg"
}

// storeAndInsert puts the original and the thumbnail, then inserts the row with q. A failed
// insert deletes both objects (best-effort).
func (s *Service) storeAndInsert(ctx context.Context, q *gen.Queries, vesselID uuid.UUID, u PhotoUpload, p gen.InsertVesselPhotoParams) (uuid.UUID, time.Time, error) {
	if err := checkUpload(u); err != nil {
		return uuid.Nil, time.Time{}, err
	}
	ct := strings.ToLower(strings.TrimSpace(strings.Split(u.ContentType, ";")[0]))
	th, err := Thumbnail(u.Data, ct)
	if err != nil {
		if errors.Is(err, ErrTooManyPixels) {
			return uuid.Nil, time.Time{}, err
		}
		return uuid.Nil, time.Time{}, ErrPhotoUnsupported
	}
	id := uuid.New()
	key, tkey := photoKeys(vesselID, id)
	if err := s.blob.Put(ctx, key, bytes.NewReader(u.Data), int64(len(u.Data))); err != nil {
		return uuid.Nil, time.Time{}, err
	}
	if err := s.blob.Put(ctx, tkey, bytes.NewReader(th.JPEG), int64(len(th.JPEG))); err != nil {
		_ = s.blob.Delete(ctx, key)
		return uuid.Nil, time.Time{}, err
	}
	p.VesselID = vesselID
	p.StorageKey, p.ThumbStorageKey = key, tkey
	p.ContentType, p.SizeBytes = ct, int64(len(u.Data))
	p.Width, p.Height = int32(th.Width), int32(th.Height)
	p.Caption = strings.TrimSpace(u.Caption)
	row, err := q.InsertVesselPhoto(ctx, p)
	if err != nil {
		_ = s.blob.Delete(ctx, key)
		_ = s.blob.Delete(ctx, tkey)
		return uuid.Nil, time.Time{}, err
	}
	return row.ID, row.CreatedAt.Time, nil
}
```

Note: `InsertVesselPhoto` returns `id` from `gen_random_uuid()`; we want OUR id so the storage key matches. Change the query to take `sqlc.arg(id)` as the first column (`INSERT INTO vessel_photos (id, vessel_id, …) VALUES (sqlc.arg(id), …)`) and set `p.ID = id`. Re-run `sqlc generate`.

Continue in `photos.go` — the OWNER side (global tables, plain tx):

```go
// --- owner ---

// ListPhotos lists the photos the owner may see, newest first.
func (s *Service) ListPhotos(ctx context.Context, identityID, vesselID uuid.UUID) ([]Photo, error) {
	v, err := s.Get(ctx, identityID, vesselID)
	if err != nil {
		return nil, err
	}
	rows, err := s.store.Queries().ListVesselPhotosForOwner(ctx, vesselID)
	if err != nil {
		return nil, err
	}
	out := make([]Photo, 0, len(rows))
	for _, r := range rows {
		out = append(out, ownerPhotoFromRow(r, v.HeroPhotoID))
	}
	return out, nil
}

// AddPhoto adds an owner photo. Count ≥ MaxPhotosPerSource → ErrTooManyPhotos.
func (s *Service) AddPhoto(ctx context.Context, identityID, vesselID uuid.UUID, u PhotoUpload) (Photo, error) {
	if _, err := s.Get(ctx, identityID, vesselID); err != nil {
		return Photo{}, err
	}
	q := s.store.Queries()
	n, err := q.CountVesselPhotos(ctx, gen.CountVesselPhotosParams{VesselID: vesselID, Source: SourceOwner})
	if err != nil {
		return Photo{}, err
	}
	if n >= MaxPhotosPerSource {
		return Photo{}, ErrTooManyPhotos
	}
	id, _, err := s.storeAndInsert(ctx, q, vesselID, u, gen.InsertVesselPhotoParams{
		Source: SourceOwner, UploaderIdentityID: pgUUID(identityID), SharedWithOwner: true,
	})
	if err != nil {
		return Photo{}, err
	}
	return s.GetPhoto(ctx, ViewerOwner(), vesselID, id)
}

// GetPhoto reads one photo as the viewer. Not visible → ErrPhotoNotFound (no leak).
func (s *Service) GetPhoto(ctx context.Context, v Viewer, vesselID, photoID uuid.UUID) (Photo, error) {
	r, err := s.store.Queries().GetVesselPhoto(ctx, gen.GetVesselPhotoParams{ID: photoID, VesselID: vesselID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Photo{}, ErrPhotoNotFound
	}
	if err != nil {
		return Photo{}, err
	}
	p := photoFromGetRow(r)
	if !photoVisibleTo(v, p) {
		return Photo{}, ErrPhotoNotFound
	}
	vr, err := s.store.Queries().GetVessel(ctx, vesselID)
	if err == nil && vr.HeroPhotoID.Valid && vr.HeroPhotoID.Bytes == photoID {
		p.IsHero = true
	}
	return p, nil
}

// OpenPhoto streams the original (size "full") or the thumbnail.
func (s *Service) OpenPhoto(ctx context.Context, p Photo, size string) (io.ReadCloser, string, error) {
	if size == "thumb" {
		rc, err := s.blob.Get(ctx, p.thumbKey)
		return rc, "image/jpeg", err
	}
	rc, err := s.blob.Get(ctx, p.storageKey)
	return rc, p.ContentType, err
}

// UpdateMyPhoto changes the caption of the owner's own photo. A harbormaster photo → ErrPhotoNotYours.
func (s *Service) UpdateMyPhoto(ctx context.Context, identityID, vesselID, photoID uuid.UUID, caption string) error {
	if _, err := s.Get(ctx, identityID, vesselID); err != nil {
		return err
	}
	p, err := s.GetPhoto(ctx, ViewerOwner(), vesselID, photoID)
	if err != nil {
		return err
	}
	if p.Source != SourceOwner {
		return ErrPhotoNotYours
	}
	if len([]rune(caption)) > MaxCaptionLen {
		return ErrCaptionTooLong
	}
	_, err = s.store.Queries().UpdateVesselPhoto(ctx, gen.UpdateVesselPhotoParams{ID: photoID, Caption: pgText(strings.TrimSpace(caption))})
	return err
}

// DeleteMyPhoto deletes the owner's own photo (the row first, then the objects, best-effort).
func (s *Service) DeleteMyPhoto(ctx context.Context, identityID, vesselID, photoID uuid.UUID) error {
	if _, err := s.Get(ctx, identityID, vesselID); err != nil {
		return err
	}
	p, err := s.GetPhoto(ctx, ViewerOwner(), vesselID, photoID)
	if err != nil {
		return err
	}
	if p.Source != SourceOwner {
		return ErrPhotoNotYours
	}
	return s.deletePhotoRow(ctx, s.store.Queries(), photoID)
}

func (s *Service) deletePhotoRow(ctx context.Context, q *gen.Queries, photoID uuid.UUID) error {
	keys, err := q.DeleteVesselPhoto(ctx, photoID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrPhotoNotFound
	}
	if err != nil {
		return err
	}
	_ = s.blob.Delete(ctx, keys.StorageKey)
	_ = s.blob.Delete(ctx, keys.ThumbStorageKey)
	return nil
}

// SetHero sets (or clears, nil) the owner's profile photo. The photo must be visible to the owner.
func (s *Service) SetHero(ctx context.Context, identityID, vesselID uuid.UUID, photoID *uuid.UUID) error {
	if _, err := s.Get(ctx, identityID, vesselID); err != nil {
		return err
	}
	if photoID != nil {
		if _, err := s.GetPhoto(ctx, ViewerOwner(), vesselID, *photoID); err != nil {
			return ErrHeroNotVisible
		}
	}
	return s.store.Queries().SetVesselHero(ctx, gen.SetVesselHeroParams{ID: vesselID, PhotoID: toPgUUID(photoID)})
}
```

The HARBORMASTER side (one tenant tx: usage-link, photo row, audit, feed):

```go
// --- harbormaster (usage-link scoped; one tenant tx per mutation) ---

// ListPhotosForTenant lists the owner's photos and this municipality's.
func (s *Service) ListPhotosForTenant(ctx context.Context, tid, vesselID uuid.UUID) ([]Photo, error) {
	var out []Photo
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		v, e := s.tenantVessel(ctx, q, vesselID)
		if e != nil {
			return e
		}
		rows, e := q.ListVesselPhotosForTenant(ctx, gen.ListVesselPhotosForTenantParams{VesselID: vesselID, TenantID: pgUUID(tid)})
		if e != nil {
			return e
		}
		out = make([]Photo, 0, len(rows))
		for _, r := range rows {
			out = append(out, tenantPhotoFromRow(r, v.HeroPhotoID))
		}
		return nil
	})
	return out, err
}

// tenantVessel is the usage-link gate inside a tenant tx: not used here → ErrNotFound.
func (s *Service) tenantVessel(ctx context.Context, q *gen.Queries, vesselID uuid.UUID) (TenantVessel, error) {
	used, err := q.VesselUsedAtTenant(ctx, pgUUID(vesselID))
	if err != nil {
		return TenantVessel{}, err
	}
	if !used {
		return TenantVessel{}, ErrNotFound
	}
	r, err := q.GetVesselForTenant(ctx, vesselID)
	if errors.Is(err, pgx.ErrNoRows) {
		return TenantVessel{}, ErrNotFound
	}
	if err != nil {
		return TenantVessel{}, err
	}
	return tenantVesselFromRow(r), nil
}

// AddPhotoForTenant adds a harbormaster photo, audits it and records it in the feed.
func (s *Service) AddPhotoForTenant(ctx context.Context, tid uuid.UUID, actor Actor, vesselID uuid.UUID, u PhotoUpload) (Photo, error) {
	var out Photo
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		v, e := s.tenantVessel(ctx, q, vesselID)
		if e != nil {
			return e
		}
		n, e := q.CountVesselPhotos(ctx, gen.CountVesselPhotosParams{VesselID: vesselID, Source: SourceHarbormaster, TenantID: pgUUID(tid)})
		if e != nil {
			return e
		}
		if n >= MaxPhotosPerSource {
			return ErrTooManyPhotos
		}
		id, _, e := s.storeAndInsert(ctx, q, vesselID, u, gen.InsertVesselPhotoParams{
			Source: SourceHarbormaster, TenantID: pgUUID(tid), UploaderUserID: toPgUUID(actor.UserID), SharedWithOwner: u.Shared,
		})
		if e != nil {
			return e
		}
		detail := map[string]any{"vesselId": vesselID, "vesselName": v.Name, "photoId": id, "shared": u.Shared, "caption": strings.TrimSpace(u.Caption)}
		if e := s.auditPhoto(ctx, q, tid, actor, v, "vessel.photo.add", "vessel.photo_added", photoAddedSentence(v.Name, SourceHarbormaster, u.Shared), detail); e != nil {
			return e
		}
		// Read it back IN the tx: GetVesselPhotoForTenant joins the uploader's name (RLS).
		out, e = s.getPhotoTx(ctx, q, ViewerTenant(tid), vesselID, id)
		return e
	})
	if err != nil {
		return Photo{}, err
	}
	return out, nil
}

// UpdatePhotoForTenant changes the caption and/or the sharing of THIS municipality's photo.
func (s *Service) UpdatePhotoForTenant(ctx context.Context, tid uuid.UUID, actor Actor, vesselID, photoID uuid.UUID, caption *string, shared *bool) (Photo, error) {
	var out Photo
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		v, e := s.tenantVessel(ctx, q, vesselID)
		if e != nil {
			return e
		}
		p, e := s.getPhotoTx(ctx, q, ViewerTenant(tid), vesselID, photoID)
		if e != nil {
			return e
		}
		if p.Source != SourceHarbormaster || p.TenantID == nil || *p.TenantID != tid {
			return ErrPhotoNotYours
		}
		if caption != nil && len([]rune(*caption)) > MaxCaptionLen {
			return ErrCaptionTooLong
		}
		params := gen.UpdateVesselPhotoParams{ID: photoID}
		if caption != nil {
			c := strings.TrimSpace(*caption)
			params.Caption = pgText(c)
		}
		if shared != nil {
			params.SharedWithOwner = pgtype.Bool{Bool: *shared, Valid: true}
		}
		if _, e := q.UpdateVesselPhoto(ctx, params); e != nil {
			return e
		}
		detail := map[string]any{"vesselId": vesselID, "vesselName": v.Name, "photoId": photoID}
		kind, sentence := "vessel.photo_updated", "changed the caption of a photo of "+v.Name
		if shared != nil && *shared != p.SharedWithOwner {
			detail["shared"] = *shared
			kind, sentence = "vessel.photo_shared", photoSharedSentence(v.Name, *shared)
		} else if caption != nil {
			detail["caption"] = strings.TrimSpace(*caption)
		}
		if e := s.auditPhoto(ctx, q, tid, actor, v, "vessel.photo.update", kind, sentence, detail); e != nil {
			return e
		}
		out, e = s.getPhotoTx(ctx, q, ViewerTenant(tid), vesselID, photoID)
		return e
	})
	return out, err
}

// DeletePhotoForTenant deletes THIS municipality's photo.
func (s *Service) DeletePhotoForTenant(ctx context.Context, tid uuid.UUID, actor Actor, vesselID, photoID uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		v, e := s.tenantVessel(ctx, q, vesselID)
		if e != nil {
			return e
		}
		p, e := s.getPhotoTx(ctx, q, ViewerTenant(tid), vesselID, photoID)
		if e != nil {
			return e
		}
		if p.Source != SourceHarbormaster || p.TenantID == nil || *p.TenantID != tid {
			return ErrPhotoNotYours
		}
		if e := s.deletePhotoRow(ctx, q, photoID); e != nil {
			return e
		}
		detail := map[string]any{"vesselId": vesselID, "vesselName": v.Name, "photoId": photoID}
		return s.auditPhoto(ctx, q, tid, actor, v, "vessel.photo.delete", "vessel.photo_removed", "removed a photo of "+v.Name, detail)
	})
}

// getPhotoTx reads one photo inside a tenant tx with the uploader's name (the tenant query).
// The UpdatePhotoForTenant handler returns its result through this too, so the PATCH
// response carries uploadedByName like the list does.
func (s *Service) getPhotoTx(ctx context.Context, q *gen.Queries, v Viewer, vesselID, photoID uuid.UUID) (Photo, error) {
	r, err := q.GetVesselPhotoForTenant(ctx, gen.GetVesselPhotoForTenantParams{ID: photoID, VesselID: vesselID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Photo{}, ErrPhotoNotFound
	}
	if err != nil {
		return Photo{}, err
	}
	p := photoFromTenantGetRow(r) // like photoFromGetRow, plus UploadedByName ("" → nil)
	if !photoVisibleTo(v, p) {
		return Photo{}, ErrPhotoNotFound
	}
	vr, err := q.GetVessel(ctx, vesselID)
	if err == nil && vr.HeroPhotoID.Valid && vr.HeroPhotoID.Bytes == photoID {
		p.IsHero = true
	}
	return p, nil
}

// GetPhotoForTenant is the admin image route's read: the usage-link, then the photo as the
// municipality's viewer, in one tenant tx.
func (s *Service) GetPhotoForTenant(ctx context.Context, tid, vesselID, photoID uuid.UUID) (Photo, error) {
	var out Photo
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		if _, e := s.tenantVessel(ctx, q, vesselID); e != nil {
			return e
		}
		p, e := s.getPhotoTx(ctx, q, ViewerTenant(tid), vesselID, photoID)
		out = p
		return e
	})
	return out, err
}

// auditPhoto writes the admin_audit_log row (target = the owner's membership here) and the
// feed row, inside the tenant tx. The feed row is guarded: it never fails the action.
func (s *Service) auditPhoto(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, v TenantVessel, action, kind, sentence string, detail map[string]any) error {
	b, err := json.Marshal(detail)
	if err != nil {
		return err
	}
	if err := q.InsertAdminAudit(ctx, gen.InsertAdminAuditParams{
		TenantID: tid, ActorUserID: toPgUUID(actor.UserID), ActorEmail: actor.Email, Action: action,
		TargetUserID: toPgUUID(v.OwnerMemberID), Detail: b,
	}); err != nil {
		return err
	}
	vid := v.ID
	fd := map[string]any{"action": action}
	for k, val := range detail {
		fd[k] = val
	}
	return feed.RecordActing(ctx, q, tid, feed.Event{
		Kind: kind, VesselID: &vid, VesselName: v.Name,
		SubjectUserID: v.OwnerMemberID, SubjectName: feed.Or(strv(v.OwnerName), v.OwnerEmail),
		Link: "/admin/vessels/" + vid.String(), Detail: fd,
	}, func(actorName string) string { return actorName + " " + sentence })
}
```

Check `feed.RecordActing`'s exact signature in `backend/internal/feed/actor.go:68` and the `feed.Event` fields; adapt. `UpdatePhotoForTenant` returns `(Photo, error)`: after the audit it reads the photo back with `getPhotoTx` and returns it, so the handler answers 200 with the row. Write the four row mappers (`ownerPhotoFromRow`, `tenantPhotoFromRow`, `photoFromGetRow`, `photoFromTenantGetRow`; the owner list and the plain get leave `UploadedByName` nil) and `pgText` (`pgtype.Text{String: s, Valid: true}`), `strv(*string) string`. `TenantVessel.OwnerName` is `*string` (check the existing DTO). `Service` gains `blob storage.Store`; `NewService(store, blob)` — update the two constructors (`cmd/server/main.go`, `map_e2e_test.go`; the documents service is built from the same `storage.Store` there, reuse that variable).

- [ ] **Step 5: Build + run**

Run: `cd backend && go build ./... && go test ./internal/vessels/ -run TestPhoto -v`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A backend
git commit -m "feat(vessels): the photo service — owner and harbormaster, one visibility rule

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 5: OpenAPI + handlers + routes

**Files:**
- Modify: `openapi/openapi.yaml`, `backend/internal/api/router.go`
- Create: `backend/internal/api/vessel_photo_handlers.go`

- [ ] **Step 1: Add the schemas and JSON routes to OpenAPI**

Schemas (beside `Vessel`):

```yaml
    VesselPhoto:
      type: object
      required: [id, vesselId, source, sharedWithOwner, caption, width, height, sizeBytes, createdAt, isHero]
      properties:
        id: { type: string, format: uuid }
        vesselId: { type: string, format: uuid }
        source: { type: string, enum: [owner, harbormaster] }
        sharedWithOwner: { type: boolean }
        caption: { type: string }
        width: { type: integer }
        height: { type: integer }
        sizeBytes: { type: integer, format: int64 }
        createdAt: { type: string, format: date-time }
        isHero: { type: boolean, description: "the owner's profile photo of the vessel" }
        municipalityName: { type: string, nullable: true, description: "set on a harbormaster photo" }
        uploadedByName: { type: string, nullable: true, description: "harbormaster reads only" }
    VesselPhotoUpdate:
      type: object
      properties:
        caption: { type: string, maxLength: 300 }
        sharedWithOwner: { type: boolean, description: "harbormaster only" }
    VesselHeroInput:
      type: object
      required: [photoId]
      properties:
        photoId: { type: string, format: uuid, nullable: true, description: "null clears the profile photo" }
```

`AdminVessel` gains `insurance: { $ref: "#/components/schemas/InsurancePolicy", nullable: true, description: "the detail read only" }`.

Paths (copy the parameter style of `/vessels/{id}`; every 4xx that can carry a message uses `content: { application/json: { schema: { $ref: "#/components/schemas/ErrorResponse" } } }`):

- `GET /vessels/{id}/photos` → `listVesselPhotos` → 200 `[VesselPhoto]`, 401, 403, 404.
- `PATCH /vessels/{id}/photos/{photoId}` → `updateVesselPhoto` (body `VesselPhotoUpdate`) → 200 `VesselPhoto`, 400 Error, 401, 403 Error, 404.
- `DELETE /vessels/{id}/photos/{photoId}` → `deleteVesselPhoto` → 204, 401, 403 Error, 404.
- `PUT /vessels/{id}/hero` → `setVesselHero` (body `VesselHeroInput`) → 204, 400 Error, 401, 403, 404.
- `GET /admin/vessels/{id}` → `getAdminVessel` → 200 `AdminVessel`, 401, 403, 404.
- `GET /admin/vessels/{id}/photos` → `listAdminVesselPhotos` → 200 `[VesselPhoto]`, 401, 403, 404.
- `PATCH /admin/vessels/{id}/photos/{photoId}` → `updateAdminVesselPhoto` (body `VesselPhotoUpdate`) → 200 `VesselPhoto`, 400 Error, 401, 403 Error, 404.
- `DELETE /admin/vessels/{id}/photos/{photoId}` → `deleteAdminVesselPhoto` → 204, 401, 403 Error, 404.

The multipart POSTs and the image GETs are hand-mounted and NOT in the spec (the `/documents` precedent). Run `make generate`. Build fails until Step 2 (the interface has new methods).

- [ ] **Step 2: Write the handlers**

`backend/internal/api/vessel_photo_handlers.go`. Shared mapping and error translation first:

```go
package api

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

func photoToAPI(p vessels.Photo) VesselPhoto {
	return VesselPhoto{
		Id: p.ID, VesselId: p.VesselID, Source: VesselPhotoSource(p.Source), SharedWithOwner: p.SharedWithOwner,
		Caption: p.Caption, Width: p.Width, Height: p.Height, SizeBytes: p.SizeBytes, CreatedAt: p.CreatedAt,
		IsHero: p.IsHero, MunicipalityName: p.MunicipalityName, UploadedByName: p.UploadedByName,
	}
}

// photoRefusal maps a photo-service error to a status + message (convention #9). ok=false
// means "not a refusal: a 500".
func photoRefusal(err error) (status int, msg, field string, ok bool) {
	switch {
	case errors.Is(err, vessels.ErrNotOwner):
		return 403, "This vessel is not yours.", "", true
	case errors.Is(err, vessels.ErrRemoved), errors.Is(err, vessels.ErrNotFound), errors.Is(err, vessels.ErrPhotoNotFound):
		return 404, "Not found.", "", true
	case errors.Is(err, vessels.ErrPhotoNotYours):
		return 403, "Only the person who added this photo can change it.", "", true
	case errors.Is(err, vessels.ErrPhotoTooLarge):
		return 413, "That photo is too large. The limit is 20 MB.", "file", true
	case errors.Is(err, vessels.ErrPhotoUnsupported):
		return 415, "Use a JPEG or PNG photo.", "file", true
	case errors.Is(err, vessels.ErrTooManyPixels):
		return 400, "That photo is too large. Use a smaller one.", "file", true
	case errors.Is(err, vessels.ErrTooManyPhotos):
		return 400, "This vessel already has 50 photos. Delete one first.", "file", true
	case errors.Is(err, vessels.ErrCaptionTooLong):
		return 400, "A caption can have at most 300 characters.", "caption", true
	case errors.Is(err, vessels.ErrHeroNotVisible):
		return 400, "Choose a photo you can see.", "photoId", true
	}
	return 0, "", "", false
}

// readPhotoUpload reads a multipart `file` (+ `caption`, `shared`) into a PhotoUpload.
func readPhotoUpload(w http.ResponseWriter, r *http.Request) (vessels.PhotoUpload, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, vessels.MaxPhotoBytes+(1<<20))
	mr, err := r.MultipartReader()
	if err != nil {
		writeAPIError(w, 400, "Send the photo as a multipart form.")
		return vessels.PhotoUpload{}, false
	}
	var u vessels.PhotoUpload
	u.Shared = true
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			if tooLarge(err) {
				writeAPIError(w, 413, "That photo is too large. The limit is 20 MB.")
			} else {
				writeAPIError(w, 400, "Send the photo as a multipart form.")
			}
			return vessels.PhotoUpload{}, false
		}
		switch part.FormName() {
		case "caption":
			b, _ := io.ReadAll(io.LimitReader(part, 4<<10))
			u.Caption = string(b)
		case "shared":
			b, _ := io.ReadAll(io.LimitReader(part, 16))
			u.Shared = strings.TrimSpace(string(b)) != "false"
		case "file":
			u.ContentType = part.Header.Get("Content-Type")
			b, e := io.ReadAll(io.LimitReader(part, vessels.MaxPhotoBytes+1))
			if e != nil {
				part.Close()
				writeAPIError(w, 400, "The upload stopped before the file was complete.")
				return vessels.PhotoUpload{}, false
			}
			u.Data = b
		}
		part.Close()
	}
	if len(u.Data) == 0 {
		writeAPIError(w, 400, "Choose a photo to upload.")
		return vessels.PhotoUpload{}, false
	}
	return u, true
}

func writePhotoRefusal(w http.ResponseWriter, err error) bool {
	st, msg, field, ok := photoRefusal(err)
	if !ok {
		return false
	}
	writeAPIErrorField(w, st, msg, field)
	return true
}
```

Add `writeAPIErrorField(w, status, message, field)` beside `writeAPIError` in `router.go` (same body, sets `Field: fieldPtr(field)` when non-empty; `fieldPtr` exists in `permit_handlers.go`).

Owner handlers (strict-gen names come from the operationIds; read `gen.go` for the exact request/response type names):

```go
func (s *Server) ListVesselPhotos(ctx context.Context, req ListVesselPhotosRequestObject) (ListVesselPhotosResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return ListVesselPhotos401Response{}, nil
	}
	ps, err := s.vessels.ListPhotos(ctx, id.IdentityID, req.Id)
	switch {
	case errors.Is(err, vessels.ErrNotOwner):
		return ListVesselPhotos403Response{}, nil
	case errors.Is(err, vessels.ErrRemoved):
		return ListVesselPhotos404Response{}, nil
	case err != nil:
		return nil, err
	}
	out := make([]VesselPhoto, 0, len(ps))
	for _, p := range ps {
		out = append(out, photoToAPI(p))
	}
	return ListVesselPhotos200JSONResponse(out), nil
}
```

Write `UpdateVesselPhoto` (body `Caption` may be nil → 400 "Give a caption." — the owner route only takes a caption; `SharedWithOwner` in the body is ignored), `DeleteVesselPhoto`, `SetVesselHero` in the same shape, mapping through `photoRefusal` to the generated typed responses (a 400/403 with a body: `…400JSONResponse(ErrorResponse{Message: msg, Field: fieldPtr(field)})`). Each owner mutation records the feed row after success with `recordPersonal`:
- update: `"vessel.photo_updated"`, `"changed the caption of a photo of "+v.Name`, detail `{photoId}`.
- delete: `"vessel.photo_removed"`, `"removed a photo of "+v.Name`.
- hero: `"vessel.hero_set"`, `"set the profile photo of "+v.Name` (or `"cleared the profile photo of "`).
Read the vessel name with `s.vessels.Get` first (it also gives the 403/404).

The hand-mounted owner routes:

```go
// handleVesselPhotoUpload (RequireAuth): POST /vessels/{id}/photos, multipart file + caption.
func (s *Server) handleVesselPhotoUpload(w http.ResponseWriter, r *http.Request) {
	id, ok := auth.IdentityFrom(r.Context())
	if !ok {
		writeAPIError(w, 401, "Sign in first.")
		return
	}
	vid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeAPIError(w, 404, "Not found.")
		return
	}
	u, ok := readPhotoUpload(w, r)
	if !ok {
		return
	}
	p, err := s.vessels.AddPhoto(r.Context(), id.IdentityID, vid, u)
	if err != nil {
		if !writePhotoRefusal(w, err) {
			slog.Error("vessel photo upload", "req", middleware.GetReqID(r.Context()), "err", err)
			writeAPIError(w, 500, "The upload failed. Try again.")
		}
		return
	}
	v, _ := s.vessels.Get(r.Context(), id.IdentityID, vid)
	s.recordPersonal(r.Context(), "vessel.photo_added", &vid, v.Name, "added a photo of "+v.Name, map[string]any{"photoId": p.ID})
	writeJSON(w, 201, photoToAPI(p))
}

// handleVesselPhotoImage streams one photo (?size=thumb|full) to its owner, with an ETag and 304.
func (s *Server) handleVesselPhotoImage(w http.ResponseWriter, r *http.Request) {
	id, ok := auth.IdentityFrom(r.Context())
	if !ok {
		writeAPIError(w, 401, "Sign in first.")
		return
	}
	vid, pid, ok := photoPathIDs(w, r)
	if !ok {
		return
	}
	if _, err := s.vessels.Get(r.Context(), id.IdentityID, vid); err != nil {
		writePhotoRefusal(w, err)
		return
	}
	p, err := s.vessels.GetPhoto(r.Context(), vessels.ViewerOwner(), vid, pid)
	if err != nil {
		if !writePhotoRefusal(w, err) {
			writeAPIError(w, 500, "Error.")
		}
		return
	}
	s.streamPhoto(w, r, p)
}

func (s *Server) streamPhoto(w http.ResponseWriter, r *http.Request, p vessels.Photo) {
	size := "full"
	if r.URL.Query().Get("size") == "thumb" {
		size = "thumb"
	}
	etag := `"` + p.ID.String() + "-" + size + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, no-cache")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	rc, ct, err := s.vessels.OpenPhoto(r.Context(), p, size)
	if err != nil {
		writeAPIError(w, 500, "Error.")
		return
	}
	defer rc.Close()
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Disposition", "inline")
	_, _ = io.Copy(w, rc)
}

func photoPathIDs(w http.ResponseWriter, r *http.Request) (uuid.UUID, uuid.UUID, bool) {
	vid, err := uuid.Parse(chi.URLParam(r, "id"))
	pid, err2 := uuid.Parse(chi.URLParam(r, "photoId"))
	if err != nil || err2 != nil {
		writeAPIError(w, 404, "Not found.")
		return uuid.Nil, uuid.Nil, false
	}
	return vid, pid, true
}
```

Write a small `writeJSON(w, status, v)` if none exists (grep first). Admin handlers: `GetAdminVessel` (strict: `s.vessels.GetForTenant` + the insurance policy via the existing `ListPoliciesForUser`-style read, or a new `GetInsurancePolicy` call on `v.InsurancePolicyID`; map to `AdminVessel` with `Insurance`), `ListAdminVesselPhotos`, `UpdateAdminVesselPhoto` (caption and/or shared), `DeleteAdminVesselPhoto`, and the hand-mounted `handleAdminVesselPhotoUpload` + `handleAdminVesselPhotoImage` (the image route calls `s.vessels.GetPhotoForTenant(ctx, id.TenantID, vid, pid)`, which does the usage-link check and the visibility check in one tenant tx, then `streamPhoto`). The admin `Actor` is `vessels.Actor{UserID: memberIDPtr(id), Email: id.Email}` — look at how `inventory` handlers build their actor (grep `inventory.Actor{` in `internal/api`) and copy it. Every admin route checks `id.IsAdminHere()`; the `RequireAdmin` group already does, keep the handler's own check for the strict-gen 403 like `ListAdminVessels`.

- [ ] **Step 3: Routes**

In `router.go`, beside the owner vessel routes (inside the same group as `/vessels/{id}`):

```go
			r.Get("/vessels/{id}/photos", si.ListVesselPhotos)
			r.Post("/vessels/{id}/photos", server.handleVesselPhotoUpload)
			r.Patch("/vessels/{id}/photos/{photoId}", si.UpdateVesselPhoto)
			r.Delete("/vessels/{id}/photos/{photoId}", si.DeleteVesselPhoto)
			r.Get("/vessels/{id}/photos/{photoId}/image", server.handleVesselPhotoImage)
			r.Put("/vessels/{id}/hero", si.SetVesselHero)
```

Beside `/admin/vessels` (the `RequireAdmin` group):

```go
			r.Get("/admin/vessels/{id}", si.GetAdminVessel)
			r.Get("/admin/vessels/{id}/photos", si.ListAdminVesselPhotos)
			r.Post("/admin/vessels/{id}/photos", server.handleAdminVesselPhotoUpload)
			r.Patch("/admin/vessels/{id}/photos/{photoId}", si.UpdateAdminVesselPhoto)
			r.Delete("/admin/vessels/{id}/photos/{photoId}", si.DeleteAdminVesselPhoto)
			r.Get("/admin/vessels/{id}/photos/{photoId}/image", server.handleAdminVesselPhotoImage)
```

Check how `si` (the strict handler) and `server` are named in that file. If the generated `Handler` registers the JSON routes itself (some groups use `HandlerWithOptions`), follow what `/admin/vessels` does today.

- [ ] **Step 4: Build + the existing tests**

Run: `cd backend && go build ./... && go vet ./internal/api/ && go test ./internal/api/ -run 'TestVesselsE2E|TestAdminVesselsE2E|TestDocumentsE2E' -timeout 900s`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A backend openapi packages/core/src/generated
git commit -m "feat(api): vessel photo routes for the owner and the harbormaster

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 6: The e2e walk-through

**Files:**
- Create: `backend/internal/api/vessel_photos_e2e_test.go`
- Modify: `backend/internal/api/activity_feed_e2e_test.go` (nothing, if the walk-through covers every kind; the coverage test reads every e2e test's rows? NO — it reads the feed written by ITS OWN walk-through. See the note below.)

**Coverage note.** `TestActivityFeedE2E`'s coverage check reads `SELECT DISTINCT kind FROM activity_feed` in its OWN database, so the five new kinds must be written INSIDE `TestActivityFeedE2E`, not only here. Put the section BETWEEN the resident's `vessel.updated` PUT (`activity_feed_e2e_test.go` ~line 399) and the `res.del("/api/v1/vessels/"+boat.Id)` (~line 416): after the delete the vessel is removed and every owner photo route answers 404. Nothing in that test applies with `boat.Id`, so FIRST insert the usage-link application for Jane's boat (the `INSERT INTO permit_applications (tenant_id, user_id, permit_type_id, application_number, vessel_id, status)` from `admin_vessels_e2e_test.go:127`, with a fresh `application_number`), or the admin's photo routes answer 404. Then: the resident uploads a photo (`vessel.photo_added`, major, resident), captions it (`vessel.photo_updated`), sets it as hero (`vessel.hero_set`), the admin adds an unshared photo (`vessel.photo_added`, major, staff, summary ends "(not shared with the owner)", link `/admin/vessels/{id}`) then shares it (`vessel.photo_shared`) and deletes it (`vessel.photo_removed`). Use the `check(...)` helper for each row. Reuse the `uploadPhoto` helper below (it lives in `vessel_photos_e2e_test.go`; both files are package `api_test`).

- [ ] **Step 1: Write the test**

```go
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

type photoJSON struct {
	Id               string  `json:"id"`
	Source           string  `json:"source"`
	SharedWithOwner  bool    `json:"sharedWithOwner"`
	Caption          string  `json:"caption"`
	Width, Height    int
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

	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	// Find the kayak type; the boater registers and adds a vessel (copy from admin_vessels_e2e_test.go).
	// ... kayakID, boater (client, email boater@ptown.test), kayakV.Id, boaterID (users.id) ...

	ownerPhotos := "/api/v1/vessels/" + kayakV.Id + "/photos"
	adminPhotos := "/api/v1/admin/vessels/" + kayakV.Id + "/photos"
	big := testJPEG(t, 1600, 900)

	// 1. The owner uploads a photo: 201, oriented size, a 480-wide JPEG thumbnail.
	var p1 photoJSON
	r := uploadPhoto(boater, ownerPhotos, "image/jpeg", big, map[string]string{"caption": "At the dock"})
	if r.StatusCode != 201 {
		t.Fatalf("owner upload: %d", r.StatusCode)
	}
	decode(t, r, &p1)
	if p1.Source != "owner" || p1.Width != 1600 || p1.Height != 900 || p1.Caption != "At the dock" || p1.IsHero {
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
	req, _ := http.NewRequest(http.MethodGet, boater.base+ownerPhotos+"/"+p1.Id+"/image?size=thumb", nil)
	req.Header.Set("If-None-Match", etag)
	if resp, _ := boater.http.Do(req); resp.StatusCode != 304 {
		t.Fatalf("conditional GET: %d", resp.StatusCode)
	}
	fr := boater.get(ownerPhotos + "/" + p1.Id + "/image")
	if fr.StatusCode != 200 || fr.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("full: %d", fr.StatusCode)
	}

	// 2. Limits: 25 MB → 413, HEIC → 415, a caption over 300 → 400 with field.
	if r := uploadPhoto(boater, ownerPhotos, "image/jpeg", make([]byte, 25<<20), nil); r.StatusCode != 413 {
		t.Fatalf("25 MB: %d", r.StatusCode)
	}
	if r := uploadPhoto(boater, ownerPhotos, "image/heic", big, nil); r.StatusCode != 415 {
		t.Fatalf("heic: %d", r.StatusCode)
	}
	if r := uploadPhoto(boater, ownerPhotos, "image/jpeg", big, map[string]string{"caption": strings.Repeat("x", 301)}); r.StatusCode != 400 {
		t.Fatalf("long caption: %d", r.StatusCode)
	}
	var pngP photoJSON
	var pb bytes.Buffer
	_ = png.Encode(&pb, image.NewRGBA(image.Rect(0, 0, 30, 60)))
	decode(t, uploadPhoto(boater, ownerPhotos, "image/png", pb.Bytes(), nil), &pngP)
	if pngP.Width != 30 || pngP.Height != 60 {
		t.Fatalf("png: %+v", pngP)
	}

	// 3. Caption, profile photo, list.
	if r := boater.patch(ownerPhotos+"/"+p1.Id, obj("caption", "Spring launch")); r.StatusCode != 200 {
		t.Fatalf("caption: %d", r.StatusCode)
	}
	if r := boater.put("/api/v1/vessels/"+kayakV.Id+"/hero", obj("photoId", p1.Id)); r.StatusCode != 204 {
		t.Fatalf("hero: %d", r.StatusCode)
	}
	var mine []photoJSON
	decode(t, boater.get(ownerPhotos), &mine)
	if len(mine) != 2 || !(mine[0].IsHero || mine[1].IsHero) {
		t.Fatalf("list: %+v", mine)
	}
	var v struct {
		HeroPhotoId *string `json:"heroPhotoId"`
	}
	decode(t, boater.get("/api/v1/vessels/"+kayakV.Id), &v)
	if v.HeroPhotoId == nil || *v.HeroPhotoId != p1.Id {
		t.Fatalf("vessel heroPhotoId: %v", v.HeroPhotoId)
	}

	// 4. The harbormaster cannot reach the vessel before a usage-link (404), and never at
	//    another municipality.
	if r := admin.get("/api/v1/admin/vessels/" + kayakV.Id); r.StatusCode != 404 {
		t.Fatalf("admin before link: %d", r.StatusCode)
	}
	// insert the usage-link application (copy from admin_vessels_e2e_test.go)
	var av struct {
		OwnerMemberId *string `json:"ownerMemberId"`
		HeroPhotoId   *string `json:"heroPhotoId"`
		RemovedAt     *string `json:"removedAt"`
	}
	decode(t, admin.get("/api/v1/admin/vessels/"+kayakV.Id), &av)
	if av.OwnerMemberId == nil || *av.OwnerMemberId != boaterID || av.HeroPhotoId == nil || av.RemovedAt != nil {
		t.Fatalf("admin vessel: %+v", av)
	}

	// 5. The harbormaster adds a private and a shared photo; audit + feed rows.
	var priv, shared photoJSON
	decode(t, uploadPhoto(admin, adminPhotos, "image/jpeg", big, map[string]string{"caption": "Hull damage, port side", "shared": "false"}), &priv)
	decode(t, uploadPhoto(admin, adminPhotos, "image/jpeg", big, map[string]string{"caption": "Tackle before the storm"}), &shared)
	if priv.SharedWithOwner || !shared.SharedWithOwner || priv.UploadedByName == nil || priv.MunicipalityName == nil {
		t.Fatalf("admin photos: %+v %+v", priv, shared)
	}
	var audits int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM admin_audit_log WHERE action='vessel.photo.add' AND tenant_id=$1 AND target_user_id=$2`, e.tenantID, boaterID).Scan(&audits); err != nil || audits != 2 {
		t.Fatalf("audit rows: %d %v", audits, err)
	}
	var feedN int
	if err := e.superPool.QueryRow(ctx, `SELECT count(*) FROM activity_feed WHERE kind='vessel.photo_added' AND actor_kind='staff' AND vessel_id=$1`, kayakV.Id).Scan(&feedN); err != nil || feedN != 2 {
		t.Fatalf("feed rows: %d %v", feedN, err)
	}
	var adminList []photoJSON
	decode(t, admin.get(adminPhotos), &adminList)
	if len(adminList) != 4 {
		t.Fatalf("admin list: %d", len(adminList))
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

	// 7. The harbormaster cannot change the owner's photo; unsharing hides it from the owner at once.
	if r := admin.patch(adminPhotos+"/"+p1.Id, obj("caption", "no")); r.StatusCode != 403 {
		t.Fatalf("admin captions owner photo: %d", r.StatusCode)
	}
	if r := admin.patch(adminPhotos+"/"+shared.Id, obj("sharedWithOwner", false)); r.StatusCode != 200 {
		t.Fatalf("unshare: %d", r.StatusCode)
	}
	req2, _ := http.NewRequest(http.MethodGet, boater.base+ownerPhotos+"/"+shared.Id+"/image?size=thumb", nil)
	req2.Header.Set("If-None-Match", `"`+shared.Id+`-thumb"`)
	if resp, _ := boater.http.Do(req2); resp.StatusCode != 404 {
		t.Fatalf("unshared conditional GET must be 404, got %d", resp.StatusCode)
	}

	// 8. A second municipality's harbormaster sees the owner's photos and none of ptown's.
	//    (Create a usage link at gloucester: the e2e env seeds two tenants; find the second
	//    tenant id and its admin the way cross_municipality_apply_e2e_test.go does.)
	// ... glouAdmin.get("/api/v1/admin/vessels/{id}/photos") → only source=owner rows ...

	// 8b. The 50-per-source limit, without 50 uploads: pad the owner's count with rows.
	if _, err := e.superPool.Exec(ctx, `INSERT INTO vessel_photos (vessel_id, source, uploader_identity_id, storage_key, thumb_storage_key, content_type, size_bytes, width, height)
		SELECT $1, 'owner', NULL, 'pad-'||g, 'pad-'||g||'.t', 'image/jpeg', 1, 1, 1 FROM generate_series(1, 48) g`, kayakV.Id); err != nil {
		t.Fatal(err)
	}
	if r := uploadPhoto(boater, ownerPhotos, "image/jpeg", big, nil); r.StatusCode != 400 {
		t.Fatalf("51st photo: %d", r.StatusCode)
	}
	if _, err := e.superPool.Exec(ctx, `DELETE FROM vessel_photos WHERE storage_key LIKE 'pad-%'`); err != nil {
		t.Fatal(err)
	}

	// 9. The owner removes the vessel: 404 for the owner, refused on apply, still there for
	//    the harbormaster.
	if r := boater.del("/api/v1/vessels/" + kayakV.Id); r.StatusCode != 204 {
		t.Fatalf("remove: %d", r.StatusCode)
	}
	if r := boater.get(ownerPhotos); r.StatusCode != 404 {
		t.Fatalf("owner photos after remove: %d", r.StatusCode)
	}
	// Apply with the removed vesselId: the holder-scoped read no longer finds it, so the apply
	// answers as it does for a stranger's vessel (a 4xx, never a 201). Copy the mooring-apply
	// body from vessels_e2e_test.go or capacity_e2e_test.go (completeProfile + a point).
	if r := boater.post("/api/v1/applications", obj( /* …a mooring apply with "vesselId", kayakV.Id… */ )); r.StatusCode < 400 || r.StatusCode >= 500 {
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
	// the removed vessel is listed with removedAt set
	// 10. Non-admin on the admin routes → 403; unauthenticated → 401 (copy the pattern from admin_vessels_e2e_test.go).
}
```

Fill the `...` parts from the two tests named. For step 8, if the test environment has only one tenant, create the second with the super-admin API (`platform_e2e_test.go` shows `POST /admin/tenants`) and a host; the `cross_municipality_apply_e2e_test.go` has the recipe.

- [ ] **Step 2: Run it (expect failures where the implementation is wrong), fix, repeat**

Run: `cd backend && go test ./internal/api/ -run TestVesselPhotosE2E -timeout 900s -v`
Expected: PASS after fixes.

- [ ] **Step 3: Add the feed section to `TestActivityFeedE2E` and run it**

Run: `cd backend && go test ./internal/api/ -run TestActivityFeedE2E -timeout 900s`
Expected: PASS, including the coverage check (no "kind … is never written" failure).

- [ ] **Step 4: Full backend gate**

Run: `cd backend && go test ./... -timeout 1500s`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A backend
git commit -m "test(api): vessel photos walk-through; the feed covers the five kinds

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 7: Web — `photoUrl`, `VesselAvatar`, `VesselCard`, the `VesselForm` fix

**Files:**
- Create: `web/src/vessels/photoUrl.ts`, `web/src/vessels/photoUrl.test.ts`, `web/src/vessels/VesselAvatar.tsx`
- Modify: `web/src/people/VesselCard.tsx`, `web/src/account/VesselForm.tsx`, `web/src/people/PersonPage.tsx`, `web/src/record/PermitRecord.tsx`

- [ ] **Step 1: The pure helper + test**

`photoUrl.ts`:

```ts
export type VesselMode = "personal" | "admin";

/** The image route of a vessel photo, in the viewer's own area (convention #20). */
export function vesselPhotoUrl(mode: VesselMode, vesselId: string, photoId: string, size: "thumb" | "full"): string {
  const base = mode === "admin" ? `/api/v1/admin/vessels/${vesselId}` : `/api/v1/vessels/${vesselId}`;
  return `${base}/photos/${photoId}/image?size=${size}`;
}

/** The vessel page of a vessel, in the viewer's own area. */
export function vesselPagePath(mode: VesselMode, vesselId: string): string {
  return mode === "admin" ? `/admin/vessels/${vesselId}` : `/account/vessels/${vesselId}`;
}
```

`photoUrl.test.ts`: two `it`s asserting the four URL shapes.

- [ ] **Step 2: `VesselAvatar`**

```tsx
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";

const SIZES = { sm: "h-10 w-10", md: "h-16 w-16", lg: "h-40 w-40" } as const;

/** THE picture of a vessel: its profile photo, or a boat placeholder. Nothing else draws one. */
export function VesselAvatar({
  vessel, mode, size = "md",
}: {
  vessel: { id: string; name: string; heroPhotoId?: string | null };
  mode: VesselMode;
  size?: keyof typeof SIZES;
}) {
  const cls = `${SIZES[size]} shrink-0 rounded-lg object-cover bg-slate-100`;
  if (vessel.heroPhotoId) {
    return <img src={vesselPhotoUrl(mode, vessel.id, vessel.heroPhotoId, "thumb")} alt={`Photo of ${vessel.name}`} className={cls} />;
  }
  return (
    <div role="img" aria-label={`No photo of ${vessel.name}`} className={`${cls} flex items-center justify-center text-slate-300`}>
      <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" fill="currentColor" aria-hidden="true">
        <path d="M3 15h18l-2 4H5l-2-4zm9-11v9h7l-7-9zm-2 2L5 13h5V6z" />
      </svg>
    </div>
  );
}
```

- [ ] **Step 3: `VesselCard`**

Add to `VesselLike`: `id: string; heroPhotoId?: string | null; removedAt?: string | null;`. Add a `mode: VesselMode` prop. In the header row, render `<VesselAvatar vessel={v} mode={mode} size="md" />` before the name block; after the commercial badge, when `v.removedAt`, a slate pill "Removed"; in the opened detail, a `<Link to={vesselPagePath(mode, v.id)}>Open →</Link>` line (brand color via `useBrand()` like PersonPage) and, when removed, a muted line "Removed by the owner on {formatDay(v.removedAt)}". Update the two call sites: `PersonPage.tsx` passes `mode={asAdmin ? "admin" : "personal"}`; `PermitRecord.tsx` passes its `mode`. Run `pnpm --filter web exec tsc --noEmit` (or the build) to find every `VesselLike` consumer that now lacks `id`.

- [ ] **Step 4: `VesselForm` passes `config`**

In `web/src/account/VesselForm.tsx` ~line 226, add `config: f.config` to the `field` object passed to `DynamicField` (check the `SchemaField`/`VesselTypeField` type name used there carries `config`).

- [ ] **Step 5: Run the affected tests**

Run: `pnpm --filter web test -- src/vessels src/people src/record src/pages/MyVessels src/pages/AdminVessels`
Expected: PASS (fixtures in `PersonPage.*.test.tsx` and `PermitRecord.*.test.tsx` may need `id` on their vessel objects; they already have ids from the API shape).

- [ ] **Step 6: Commit**

```bash
git add web/src/vessels web/src/people web/src/account web/src/record
git commit -m "feat(web): VesselAvatar, the vessel card opens the vessel page

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 8: Web — `VesselPhotos` (the gallery)

**Files:**
- Create: `web/src/vessels/VesselPhotos.tsx`

Its tests live in the page tests (Task 9), since the gallery always renders inside the page (convention #17: integration tests, not component unit tests).

- [ ] **Step 1: Write the component**

Props: `{ vesselId: string; vesselName: string; mode: VesselMode; heroPhotoId: string | null; onChanged: () => void }`. State: `photos: VesselPhoto[] | null`, `open: VesselPhoto | null` (the dialog), `uploading: {done, total} | null`, `uploadError: string | null`, `caption` (the upload caption), `shared` (admin, default true), `confirmDelete: string | null`.

Behavior:
- Load: `api.GET(mode === "admin" ? "/admin/vessels/{id}/photos" : "/vessels/{id}/photos", …)`. Empty → "No photos yet."
- Grid: `<ul aria-label="Photos">` of `<li>` buttons; each shows `<img src={vesselPhotoUrl(mode, vesselId, p.id, "thumb")} alt={p.caption || "Photo"} />`, the caption, "Profile photo" when `p.isHero`, and a source line: personal + harbormaster → "Added by the {p.municipalityName} harbormaster"; admin + harbormaster → `p.sharedWithOwner ? "Shared with the owner" : "Not shared with the owner"` (+ `· {p.uploadedByName}`); admin + owner → "Added by the owner".
- Upload: `<input type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label="Add photos">`, a caption `TextField`, admin: `<label><input type="checkbox" checked={shared}/> Share these with the owner</label>`. On change: for each file in turn, `fetch(`${window.location.origin}${base}/photos`, { method: "POST", body: fd, headers: { "X-CSRF-Token": await csrfToken_() }, credentials: "include" })` with `fd.append("caption", caption); fd.append("shared", String(shared)); fd.append("file", file)` (copy the exact fetch shape from `web/src/ui/DocumentField.tsx`). Show "Uploading N of M…". A non-2xx: read the JSON body's `message` and set `uploadError` (rendered in a `role="alert"` beside the input), stop. After the loop: reload, `flash.success("Photo added.")`, `onChanged()`.
- Dialog (`<div role="dialog" aria-label={caption || "Photo"}>`): the full image, the caption as an editable field with a `SaveButton` when the viewer may edit (personal: `p.source === "owner"`; admin: `p.source === "harbormaster"`), **Make profile photo** (personal only, hidden when `isHero`; `PUT /vessels/{id}/hero {photoId}`), admin: a **Share with the owner** checkbox (`PATCH …/photos/{pid} {sharedWithOwner}`), **Delete** (first click → "Delete this photo?" + a second **Delete** button; `DELETE …/photos/{pid}`), **Close**. Every mutation goes through `apiCall` (flash on error with the server message), then reload + `onChanged()`.

Use `api.PATCH("/vessels/{id}/photos/{photoId}", …)` / the admin paths — the generated client has them after `make generate`.

- [ ] **Step 2: Type-check**

Run: `pnpm --filter web exec tsc --noEmit -p .`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add web/src/vessels/VesselPhotos.tsx
git commit -m "feat(web): the vessel photo gallery

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 9: Web — `VesselPage` (both modes), routes, tests

**Files:**
- Create: `web/src/vessels/VesselPage.tsx`, `web/src/vessels/VesselPage.personal.test.tsx`, `web/src/vessels/VesselPage.admin.test.tsx`
- Modify: `web/src/App.tsx`, `backend/internal/webui/embed.go`

- [ ] **Step 1: Write the failing page tests**

Fixture shapes: `Vessel` (personal: `GET /vessels/{id}` + `/vessel-types` + `/insurance-policies/mine` for the form), `AdminVessel` with `ownerMemberId`, `removedAt`, `insurance`, and `VesselPhoto[]`. Use `renderWithProviders(<VesselPage mode="personal" />, { route: "/account/vessels/v1", path: "/account/vessels/:id" })` — check `renderWithProviders`'s options in `web/src/test/renderWithProviders.tsx` for the route/path names it takes.

Personal cases:
1. renders the name as the heading, the avatar `img` with `src` containing `/api/v1/vessels/v1/photos/p1/image?size=thumb`, the gallery lists two photos, the harbormaster one says "Added by the Provincetown harbormaster", and the page title contains the vessel name.
2. saving the form stays on the page: change the name, click Save, the PUT is received, the heading updates, no navigation.
3. "Make profile photo" in the dialog PUTs `/vessels/v1/hero` with the photo id.
4. an upload that answers 415 shows "Use a JPEG or PNG photo." in an alert. (MSW: `http.post("*/api/v1/vessels/v1/photos", () => HttpResponse.json({message: "Use a JPEG or PNG photo."}, {status: 415}))`; drive the file input with `userEvent.upload`.)
5. "Remove this vessel" → second click → DELETE received → navigates to `/account/vessels`.

Admin cases:
1. the owner's name links to `/admin/users/m1`; with `ownerMemberId: null` no link.
2. `removedAt` set → "Removed by the owner on Oct 10, 2026".
3. no "Make profile photo" button anywhere; a harbormaster photo shows "Not shared with the owner" and the dialog's Share checkbox PATCHes `{sharedWithOwner: true}`.
4. the upload form has the "Share these with the owner" checkbox, checked.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter web test -- src/vessels/VesselPage`
Expected: FAIL (module not found).

- [ ] **Step 3: Write the page**

```tsx
export default function VesselPage({ mode }: { mode: VesselMode }) {
  const { id = "" } = useParams();
  // personal: GET /vessels/{id}, /vessel-types, /insurance-policies/mine; admin: GET /admin/vessels/{id}
  // usePageTitle(vessel?.name ?? "Vessel")
  // PageShell title={name} backLink={{ to: mode === "admin" ? "/admin/vessels" : "/account/vessels", label: ... }}
  ...
}
```

Header: `VesselAvatar` (lg) + name, `{typeName} · {lengthFt} ft`, the commercial badge, admin: "Owner: {ownerName || ownerEmail}" (a `Link` to `/admin/users/{ownerMemberId}` when set), the removed notice (`formatDay`). Sections (use `Card` + an `h2`): personal → "Details" (`VesselForm` with `onSaved={(v) => { setVessel(v); flash.success("Saved."); }}` — check `VesselForm`'s `onSaved` signature; it hands back the saved vessel per the CLAUDE.md note), "Photos" (`VesselPhotos` with `onChanged={reload}`), "Remove this vessel" (`Button variant="secondary"`, two clicks, then `api.DELETE("/vessels/{id}")` and `navigate("/account/vessels")`). Admin → "Details" (`DetailGrid`/`DetailItem` rows: type, length, commercial, each `fieldValues` entry through `humanizeKey`/`formatValue` from `people/display.ts`; the insurance through `InsuranceSummary` or "No insurance policy linked."), "Photos". 404 → "We could not find this vessel." with a link back.

Check `PageShell`'s `backLink` prop shape (grep `backLink` in `web/src/ui/PageShell.tsx`).

- [ ] **Step 4: Routes + webui**

`App.tsx`: `/account/vessels/:id` → `<RequireAuth><VesselPage mode="personal" /></RequireAuth>`; `/admin/vessels/:id` → `<RequireAdmin><VesselPage mode="admin" /></RequireAdmin>`. `embed.go` routeTable: `{[]string{"account","vessels",":id"}, "Vessel", "One of the vessels on your {M} account."}` and `{[]string{"admin","vessels",":id"}, "Vessel", "Harbor administration — {M}."}`. Run `cd backend && go test ./internal/webui/`.

- [ ] **Step 5: Run the page tests until green**

Run: `pnpm --filter web test -- src/vessels`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add web/src/vessels web/src/App.tsx backend/internal/webui/embed.go
git commit -m "feat(web): the vessel page in the personal and the admin area

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 10: Web — the two lists

**Files:**
- Create: `web/src/vessels/filterVessels.ts`, `web/src/vessels/filterVessels.test.ts`
- Modify: `web/src/pages/MyVessels.tsx`, `web/src/pages/MyVessels.test.tsx`, `web/src/pages/AdminVessels.tsx`, `web/src/pages/AdminVessels.test.tsx`

- [ ] **Step 1: `filterVessels` + test**

```ts
import type { components } from "@harbor/core";
type AdminVessel = components["schemas"]["AdminVessel"];

/** Case-insensitive match over the boat, its type, the owner, and the registration values. */
export function filterVessels(vessels: AdminVessel[], q: string): AdminVessel[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return vessels;
  return vessels.filter((v) => {
    const fv = (v.fieldValues ?? {}) as Record<string, unknown>;
    const hay = [v.name, v.typeName, v.ownerName ?? "", v.ownerEmail, fv.registration_number, fv.town_permit_number]
      .filter((s): s is string => typeof s === "string")
      .join(" ")
      .toLowerCase();
    return hay.includes(needle);
  });
}
```

Test: matches by boat name, owner email, registration; an empty query returns everything; no match → `[]`.

- [ ] **Step 2: Update the list tests first**

`MyVessels.test.tsx`: the list case asserts each row is a link to `/account/vessels/v1` (`screen.getByRole("link", { name: /Sea Breeze/ })`) and shows the placeholder (`getByRole("img", { name: /No photo of/ })`) or the `img` when `heroPhotoId` is set; the old Edit/Delete buttons are gone; after "Add a vessel" + save, the test asserts navigation to `/account/vessels/<new id>` (render with a `MemoryRouter` route table or check `renderWithProviders` returns the history; see how `AdminPermitTypes.test.tsx` asserts navigation).

`AdminVessels.test.tsx`: rows are links to `/admin/vessels/v1`; typing "otter" in the search box (`getByRole("searchbox")` or `getByLabelText(/Search/)`) leaves one row; a vessel with `removedAt` shows a "Removed" badge.

- [ ] **Step 3: Run to see them fail, then update the pages**

`MyVessels.tsx`: the `<li>` rows become `<RowLink to={`/account/vessels/${v.id}`}>` with `<VesselAvatar vessel={v} mode="personal" size="sm" />` + the name/type block; drop `startEdit`/`remove` and the two buttons. `VesselForm`'s `onSaved` for a NEW vessel: `navigate(`/account/vessels/${saved.id}`)` (keep `returnToList` for cancel). Keep the subtitle.

`AdminVessels.tsx`: a `TextField` (or a plain `<input type="search" aria-label="Search by boat, owner or registration">`) above the `Card`; `filterVessels(vessels, q)`; each row a `RowLink` to `/admin/vessels/${v.id}` with `VesselAvatar` (sm, mode admin) and, when `v.removedAt`, `<span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-700">Removed</span>`. "No vessels match." when the filter empties a non-empty list.

- [ ] **Step 4: Run**

Run: `pnpm --filter web test -- src/pages/MyVessels src/pages/AdminVessels src/vessels/filterVessels`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/vessels/filterVessels.ts web/src/vessels/filterVessels.test.ts web/src/pages/MyVessels.tsx web/src/pages/MyVessels.test.tsx web/src/pages/AdminVessels.tsx web/src/pages/AdminVessels.test.tsx
git commit -m "feat(web): vessel lists open the vessel page; the admin list searches

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 11: CLAUDE.md, the full gate, push

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: CLAUDE.md**

Under "## Vessels (built …)", add a subsection **"Vessel photos, the vessel page, and vessel removal (built; migration 0084, `internal/vessels/photos.go`, `web/src/vessels/`)"** that states, in the house style: the table and the two vessel columns; the ONE visibility rule; who may reach a vessel (owner 403/404 contract, `ErrRemoved`, the usage-link `VesselUsedAtTenant`); the profile photo is the owner's choice; originals kept, thumbnail 480 px JPEG, EXIF orientation, JPEG/PNG/WebP only (HEIC 415, Safari converts), 20 MB, 50 per source, 40 MP guard; the routes (owner + admin; the multipart + image routes are hand-mounted, not in the spec, like `/documents`; ETag + `no-cache` + 304); the tenant tx with audit (`vessel.photo.*`, target = the owner's membership) + the five feed kinds; the web: `VesselAvatar` is THE picture, `VesselPhotos`, `VesselPage` (`mode`), `MyVessels`/`AdminVessels` rows link, `filterVessels`, `VesselCard` `mode`; `VesselForm` passes `config`; tests. Add the five kinds to the feed section's kind list sentence ("vessels and documents"). Add the two webui routes to convention #13's maintenance note if it lists routes (it does not; skip). In the "Vessels" bullet list, note `DELETE /vessels/{id}` is a soft remove.

- [ ] **Step 2: The gate**

Run, and paste the tail of each into the commit message body if anything is notable:
```
cd backend && go test ./... -timeout 1500s
pnpm --filter web test
pnpm --filter web build
```
Expected: all PASS / build OK.

- [ ] **Step 3: Commit and push to staging**

```bash
git add CLAUDE.md
git commit -m "docs: vessel photos, the vessel page and vessel removal

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
git push origin staging
```

Then check the Railway staging deploy (the `use-railway` skill) and report: migration 0084 applied, `/api/v1/health` 200.
