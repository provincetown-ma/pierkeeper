# Insurance certificate reading — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A boater uploads a certificate of insurance (PDF or photo); the server reads the policy details with Claude, the policy form fills in, the boater confirms, and the certificate stays linked to the policy.

**Architecture:** A new Go package `internal/insurance` owns the reading: a `CertificateReader` interface (Claude behind it, a fake for tests), the PDF page trim, the normalizer, the limits, and a `Service.Extract` that stores the file through the existing `documents` service and records every model call in a new `insurance_extractions` table. One hand-mounted multipart route exposes it. The policy table gains the certificate link and coverage columns. The web `PolicyForm` gets a certificate picker that pre-fills the inputs; nothing is saved until Save.

**Tech Stack:** Go 1.25, chi, pgx/sqlc, golang-migrate, `github.com/anthropics/anthropic-sdk-go` v1.84.0 (structured outputs via `OutputConfig.Format`), `github.com/pdfcpu/pdfcpu` v0.16.3 (page count + trim), React/Vite/TS, Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-10-22-insurance-certificate-extraction-design.md`. Read it first. Three small deviations, decided while planning (the spec was updated to match): (1) the reader returns the model's raw answer plus token usage and the SERVICE normalizes it (the spec's `Read(ctx, file) (Draft, error)` collapsed both); (2) the JSON schema asks for the liability limit as a NUMBER of dollars, so no money-string parsing is needed — the date fallbacks stay; (3) **no server-side refusal fallback**: the Go SDK's normal `Messages.New` has no typed field for it, a refusal of an insurance certificate is rare, and the failed-read arm already covers it (the person types the values). The request stays on the GA endpoint with no beta header.

**Conventions that apply on every task:** write in Simplified Technical English (CLAUDE.md); every change ships with tests (#17); refusals are `ErrorResponse` with `field` (#9); a new feed kind must be written by a test (#21); regenerate with `make generate` after touching `openapi/openapi.yaml`, `cd backend && sqlc generate` after touching `queries/` or `sqlc.yaml`. Commit after each task on the `staging` branch. Run Go tests from `backend/` (they need Docker or `HARBOR_TEST_DATABASE_URL`; see CLAUDE.md "Testing"). The certificate fixtures in `docs/superpowers/specs/fixtures/coi/` are **ignored by git and must never be committed**.

---

## File map

**Create**
- `backend/migrations/0087_insurance_certificates.up.sql` / `.down.sql` — the columns + the `insurance_extractions` table.
- `backend/internal/db/migrate_insurance_certificates_test.go` — up/down/refusal.
- `backend/queries/insurance_extractions.sql` — insert + two counts.
- `backend/internal/insurance/reader.go` — `Input`, `RawAnswer`, `Usage`, `Fields`, `Draft`, `CertificateReader`, `FakeReader`, `ErrUnreadable`.
- `backend/internal/insurance/normalize.go` (+ `_test`) — `Normalize(raw, today) Draft`.
- `backend/internal/insurance/pdf.go` (+ `_test`) — `PrepareForModel` (page count, trim to 4).
- `backend/internal/insurance/limits.go` (+ `_test`) — `Limits`, `LimitKind`, `LimitMessage`, `Exceeded`.
- `backend/internal/insurance/claude.go` (+ `claude_test.go`) — the Claude reader, the prompt, the schema.
- `backend/internal/insurance/service.go` — `Service.Extract`.
- `backend/internal/insurance/live_test.go` — the env-gated fixture test.
- `backend/internal/api/insurance_extract_handler.go` — the multipart route.
- `backend/internal/api/insurance_extract_e2e_test.go` — the e2e.
- `web/src/lib/postForm.ts` — the shared multipart POST (moved out of `vessels/uploadPhoto.ts`).
- `web/src/account/certificate.ts` — `readCertificate(file)`.
- `web/src/account/CertificatePicker.tsx` — the picker block.
- `web/src/account/PolicyForm.test.tsx` — the form tests.

**Modify**
- `backend/internal/config/config.go` — `AnthropicModel`, `InsuranceExtractionDailyCap`, `ClaudeConfigured()`.
- `backend/sqlc.yaml` — add 0087.
- `backend/queries/vessels.sql` — the policy queries carry the new columns.
- `backend/queries/documents.sql` — the usage-link gains the policy branch.
- `backend/queries/granted_permits.sql` — the three insurance joins carry four more columns.
- `backend/internal/vessels/service.go` — `Policy` DTO + the mappings + the writes.
- `backend/internal/applications/permit_view.go` — `PermitInsurance` + `insuranceFrom` + the enrich path.
- `backend/internal/api/vessel_handlers.go` — `policyToAPI`, `policyFromInput`, the `documentId` ownership check in Create/Update.
- `backend/internal/api/application_handlers.go` — the `PermitInsurance` mapping.
- `backend/internal/api/auth_handlers.go` — `Me.features`.
- `backend/internal/api/server.go` — the `extraction` field + `SetInsuranceExtraction`.
- `backend/internal/api/router.go` — mount the route.
- `backend/internal/feed/kinds.go` — `insurance.certificate_read`.
- `backend/internal/api/activity_feed_e2e_test.go` — the coverage step.
- `backend/internal/api/map_e2e_test.go` — the fake reader in the e2e env.
- `backend/cmd/server/main.go` — wiring.
- `openapi/openapi.yaml` — `InsuranceExtraction`, `InsuranceExtractionFields`, `MeFeatures`, the policy fields, `PermitInsurance` fields.
- `web/src/auth/AuthProvider.tsx` — `Me.features`.
- `web/src/vessels/uploadPhoto.ts` — import `postForm` from `lib`.
- `web/src/account/PolicyForm.tsx` — the picker + the new inputs.
- `web/src/people/InsuranceSummary.tsx` — the new rows + the certificate link.
- `web/src/test/server.ts` — `defaultMe.features`.
- `CLAUDE.md`, `README.md`, `docs/prod-launch-checklist.md`.

---

### Task 1: Dependencies and config

**Files:**
- Modify: `backend/go.mod` (via `go get`)
- Modify: `backend/internal/config/config.go`
- Create: `backend/internal/config/config_test.go`

- [ ] **Step 1: Add the two modules**

```bash
cd backend && go get github.com/anthropics/anthropic-sdk-go@v1.84.0 github.com/pdfcpu/pdfcpu@v0.16.3 && go mod tidy
```
Expected: `go.mod` lists both under `require`. (They are unused until Task 5; `go mod tidy` keeps them only once code imports them — so run `go mod tidy` again at the end of Task 6 if they were dropped. Alternative: run the `go get` at the start of Task 5 instead.)

- [ ] **Step 2: Write the failing config test**

`backend/internal/config/config_test.go`:
```go
package config

import "testing"

func TestClaudeConfigured(t *testing.T) {
	for _, k := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_FEDERATION_RULE_ID"} {
		t.Setenv(k, "")
	}
	if ClaudeConfigured() {
		t.Fatal("no credential in the environment: want false")
	}
	t.Setenv("ANTHROPIC_FEDERATION_RULE_ID", "fedrule_01")
	if !ClaudeConfigured() {
		t.Fatal("a federation rule is a credential: want true")
	}
	t.Setenv("ANTHROPIC_FEDERATION_RULE_ID", "")
	t.Setenv("ANTHROPIC_API_KEY", "sk-ant-test")
	if !ClaudeConfigured() {
		t.Fatal("an API key is a credential: want true")
	}
}

func TestLoadInsuranceExtraction(t *testing.T) {
	t.Setenv("ANTHROPIC_MODEL", "")
	t.Setenv("INSURANCE_EXTRACTION_DAILY_CAP", "")
	c := Load()
	if c.AnthropicModel != "claude-opus-5-5" || c.InsuranceExtractionDailyCap != 200 {
		t.Fatalf("defaults: %q %d", c.AnthropicModel, c.InsuranceExtractionDailyCap)
	}
	t.Setenv("ANTHROPIC_MODEL", "claude-sonnet-5-5")
	t.Setenv("INSURANCE_EXTRACTION_DAILY_CAP", "0")
	c = Load()
	if c.AnthropicModel != "claude-sonnet-5-5" || c.InsuranceExtractionDailyCap != 0 {
		t.Fatalf("overrides: %q %d", c.AnthropicModel, c.InsuranceExtractionDailyCap)
	}
	t.Setenv("INSURANCE_EXTRACTION_DAILY_CAP", "abc")
	if Load().InsuranceExtractionDailyCap != 200 {
		t.Fatal("a bad number keeps the default")
	}
}
```

- [ ] **Step 3: Run it to see it fail**

Run: `cd backend && go test ./internal/config/ -run 'TestClaudeConfigured|TestLoadInsuranceExtraction'`
Expected: FAIL, `undefined: ClaudeConfigured`.

- [ ] **Step 4: Add the config fields**

In `backend/internal/config/config.go`, add to the `Config` struct (after the Stripe block):
```go
	// Insurance certificate reading (Claude). The SDK reads its OWN credential from the
	// environment (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or the Workload Identity
	// Federation variables); the config never holds the key. AnthropicModel is the model
	// id (a cheaper model is a config change). InsuranceExtractionDailyCap bounds the whole
	// deployment per day; 0 = no cap.
	AnthropicModel              string
	InsuranceExtractionDailyCap int
```
In `Load()`, add:
```go
		AnthropicModel:              env("ANTHROPIC_MODEL", "claude-opus-5-5"),
		InsuranceExtractionDailyCap: envInt("INSURANCE_EXTRACTION_DAILY_CAP", 200),
```
Add the helpers at the bottom:
```go
// ClaudeConfigured reports whether a Claude API credential is in the environment. It mirrors
// the SDK's own chain (an API key, an auth token, or a federation rule) without reading the
// value: the SDK resolves the credential itself when the client is built.
func ClaudeConfigured() bool {
	for _, k := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_FEDERATION_RULE_ID"} {
		if os.Getenv(k) != "" {
			return true
		}
	}
	return false
}

// envInt reads an integer env var; empty or not a number → def.
func envInt(k string, def int) int {
	v := os.Getenv(k)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(strings.TrimSpace(v))
	if err != nil {
		return def
	}
	return n
}
```
Add `"strconv"` to the imports.

- [ ] **Step 5: Run the tests**

Run: `cd backend && go test ./internal/config/`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/go.mod backend/go.sum backend/internal/config/
git commit -m "feat(config): the Claude model and the certificate-reading cap

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: Migration 0087

**Files:**
- Create: `backend/migrations/0087_insurance_certificates.up.sql`, `backend/migrations/0087_insurance_certificates.down.sql`
- Create: `backend/internal/db/migrate_insurance_certificates_test.go`
- Modify: `backend/sqlc.yaml`

- [ ] **Step 1: Write the failing migration test**

`backend/internal/db/migrate_insurance_certificates_test.go`:
```go
package db_test

import (
	"context"
	"testing"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// TestInsuranceCertificatesMigration applies 0087, checks the policy columns and the
// insurance_extractions table, that the down refuses while an extraction row exists, then
// round-trips.
func TestInsuranceCertificatesMigration(t *testing.T) {
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	m, closeM := depthMigrator(t, superDSN)
	defer closeM()
	if err := m.Migrate(87); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate to 87: %v", err)
	}
	pool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	var iid, docID, polID string
	if err := pool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('p87@x.test','active') RETURNING id::text`).Scan(&iid); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO documents (identity_id, storage_key, original_filename, content_type, size_bytes)
		VALUES ($1,'k','coi.pdf','application/pdf',10) RETURNING id::text`, iid).Scan(&docID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO insurance_policies (identity_id, insured_name, document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email)
		VALUES ($1,'Jane',$2,50000000,'Sea Breeze','ABC12345D404','Bay State Agency','555-010-2883','a@b.test') RETURNING id::text`, iid, docID).Scan(&polID); err != nil {
		t.Fatalf("the policy columns: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO insurance_extractions (identity_id, document_id, model, status, input_tokens, output_tokens, duration_ms)
		VALUES ($1,$2,'claude-opus-5-5','ok',9000,300,2100)`, iid, docID); err != nil {
		t.Fatalf("the extractions table: %v", err)
	}
	// Deleting the document clears the link, never the policy.
	if _, err := pool.Exec(ctx, `DELETE FROM documents WHERE id=$1`, docID); err != nil {
		t.Fatal(err)
	}
	var hasDoc bool
	if err := pool.QueryRow(ctx, `SELECT document_id IS NOT NULL FROM insurance_policies WHERE id=$1`, polID).Scan(&hasDoc); err != nil || hasDoc {
		t.Fatalf("document_id must be SET NULL on delete: %v %v", hasDoc, err)
	}
	if err := m.Steps(-1); err == nil {
		t.Fatal("0087 down must refuse while an extraction row exists")
	}
	if err := m.Force(87); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM insurance_extractions`); err != nil {
		t.Fatal(err)
	}
	if err := m.Steps(-1); err != nil {
		t.Fatalf("0087 down: %v", err)
	}
	var has bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='insurance_policies' AND column_name='document_id')`).Scan(&has); err != nil || has {
		t.Fatal("down must drop the policy columns")
	}
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_name='insurance_extractions')`).Scan(&has); err != nil || has {
		t.Fatal("down must drop insurance_extractions")
	}
	if err := m.Steps(1); err != nil {
		t.Fatalf("0087 up again: %v", err)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/db/ -run TestInsuranceCertificatesMigration -timeout 300s`
Expected: FAIL at "migrate to 87" (no such version).

- [ ] **Step 3: Write the up migration**

`backend/migrations/0087_insurance_certificates.up.sql`:
```sql
-- 0087: insurance certificate reading. A policy keeps the certificate it was read from (a
-- document, 0059) and the coverage details the certificate states. insurance_extractions
-- records every call to the model: global and identity-owned, non-RLS like documents. The
-- per-person and per-deployment limits are counted from it, and it holds the token spend.
ALTER TABLE insurance_policies
    ADD COLUMN document_id           uuid REFERENCES documents(id) ON DELETE SET NULL,
    ADD COLUMN liability_limit_cents bigint,
    ADD COLUMN vessel_name           text NOT NULL DEFAULT '',
    ADD COLUMN hull_id               text NOT NULL DEFAULT '',
    ADD COLUMN agent_name            text NOT NULL DEFAULT '',
    ADD COLUMN agent_phone           text NOT NULL DEFAULT '',
    ADD COLUMN agent_email           text NOT NULL DEFAULT '';
CREATE INDEX idx_insurance_policies_document ON insurance_policies (document_id);

CREATE TABLE insurance_extractions (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id   uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    document_id   uuid REFERENCES documents(id) ON DELETE SET NULL,
    model         text NOT NULL,
    status        text NOT NULL CHECK (status IN ('ok', 'failed')),
    input_tokens  integer NOT NULL DEFAULT 0,
    output_tokens integer NOT NULL DEFAULT 0,
    duration_ms   integer NOT NULL DEFAULT 0,
    error         text NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_insurance_extractions_identity_created ON insurance_extractions (identity_id, created_at);
CREATE INDEX idx_insurance_extractions_created ON insurance_extractions (created_at);
```

- [ ] **Step 4: Write the down migration**

`backend/migrations/0087_insurance_certificates.down.sql`:
```sql
-- Refuse while an extraction row exists: the rows are the record of what was spent.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM insurance_extractions) THEN
    RAISE EXCEPTION '0087 down: insurance_extractions has rows; delete them first';
  END IF;
END $$;
DROP TABLE insurance_extractions;
DROP INDEX IF EXISTS idx_insurance_policies_document;
ALTER TABLE insurance_policies
    DROP COLUMN agent_email,
    DROP COLUMN agent_phone,
    DROP COLUMN agent_name,
    DROP COLUMN hull_id,
    DROP COLUMN vessel_name,
    DROP COLUMN liability_limit_cents,
    DROP COLUMN document_id;
```

- [ ] **Step 5: Add 0087 to sqlc.yaml**

In `backend/sqlc.yaml`, after `- "migrations/0086_vessel_conversations.up.sql"` add:
```yaml
      - "migrations/0087_insurance_certificates.up.sql"
```

- [ ] **Step 6: Run the migration test**

Run: `cd backend && go test ./internal/db/ -run TestInsuranceCertificatesMigration -timeout 300s`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/migrations/0087_* backend/internal/db/migrate_insurance_certificates_test.go backend/sqlc.yaml
git commit -m "feat(db): 0087 links a certificate to a policy and records each reading

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: Queries and the Go consumers of the policy columns

**Files:**
- Create: `backend/queries/insurance_extractions.sql`
- Modify: `backend/queries/vessels.sql`, `backend/queries/documents.sql`, `backend/queries/granted_permits.sql`
- Modify: `backend/internal/vessels/service.go`, `backend/internal/applications/permit_view.go`

- [ ] **Step 1: The extraction queries**

`backend/queries/insurance_extractions.sql`:
```sql
-- name: InsertInsuranceExtraction :one
-- One row per call that reached the model (ok or failed). A request refused before the
-- call writes no row, so it spends no allowance.
INSERT INTO insurance_extractions (identity_id, document_id, model, status, input_tokens, output_tokens, duration_ms, error)
VALUES (sqlc.arg(identity_id), sqlc.narg(document_id), sqlc.arg(model), sqlc.arg(status), sqlc.arg(input_tokens), sqlc.arg(output_tokens), sqlc.arg(duration_ms), sqlc.arg(error))
RETURNING id;

-- name: CountInsuranceExtractionsForIdentitySince :one
SELECT count(*) FROM insurance_extractions WHERE identity_id = sqlc.arg(identity_id) AND created_at >= sqlc.arg(since);

-- name: CountInsuranceExtractionsSince :one
-- The whole deployment, every person.
SELECT count(*) FROM insurance_extractions WHERE created_at >= sqlc.arg(since);
```

- [ ] **Step 2: The policy queries carry the new columns**

In `backend/queries/vessels.sql` replace the five policy queries:
```sql
-- name: ListInsuranceByIdentity :many
SELECT id, insured_name, provider, policy_number, effective_date, expiry_date, created_at,
       document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email
FROM insurance_policies WHERE identity_id = $1 ORDER BY created_at DESC;

-- name: ListInsuranceUsedAtTenantForIdentity :many
-- HM view of one user's insurance = the identity's policies LINKED to a vessel used at this
-- tenant (same usage root). Run inside WithTenantTx.
SELECT DISTINCT ip.id, ip.insured_name, ip.provider, ip.policy_number, ip.effective_date, ip.expiry_date, ip.created_at,
       ip.document_id, ip.liability_limit_cents, ip.vessel_name, ip.hull_id, ip.agent_name, ip.agent_phone, ip.agent_email
FROM insurance_policies ip
JOIN vessels v ON v.insurance_policy_id = ip.id
WHERE ip.identity_id = sqlc.arg(identity_id) AND v.id IN (
  SELECT pa.vessel_id FROM permit_applications pa WHERE pa.vessel_id IS NOT NULL
  UNION
  SELECT pm_pa.vessel_id FROM permits pm
    JOIN permit_applications pm_pa ON pm_pa.id = pm.application_id
    WHERE pm_pa.vessel_id IS NOT NULL
)
ORDER BY ip.created_at DESC;

-- name: GetInsurancePolicy :one
SELECT id, identity_id, insured_name, provider, policy_number, effective_date, expiry_date,
       document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email
FROM insurance_policies WHERE id = $1;

-- name: CreateInsurancePolicy :one
INSERT INTO insurance_policies (identity_id, insured_name, provider, policy_number, effective_date, expiry_date,
  document_id, liability_limit_cents, vessel_name, hull_id, agent_name, agent_phone, agent_email)
VALUES (sqlc.arg(identity_id), sqlc.arg(insured_name), sqlc.arg(provider), sqlc.arg(policy_number), sqlc.narg(effective_date), sqlc.narg(expiry_date),
  sqlc.narg(document_id), sqlc.narg(liability_limit_cents), sqlc.arg(vessel_name), sqlc.arg(hull_id), sqlc.arg(agent_name), sqlc.arg(agent_phone), sqlc.arg(agent_email))
RETURNING id;

-- name: UpdateInsurancePolicy :exec
UPDATE insurance_policies SET insured_name = sqlc.arg(insured_name), provider = sqlc.arg(provider),
  policy_number = sqlc.arg(policy_number), effective_date = sqlc.narg(effective_date), expiry_date = sqlc.narg(expiry_date),
  document_id = sqlc.narg(document_id), liability_limit_cents = sqlc.narg(liability_limit_cents),
  vessel_name = sqlc.arg(vessel_name), hull_id = sqlc.arg(hull_id),
  agent_name = sqlc.arg(agent_name), agent_phone = sqlc.arg(agent_phone), agent_email = sqlc.arg(agent_email),
  updated_at = now()
WHERE id = sqlc.arg(id) AND identity_id = sqlc.arg(identity_id);
```
`DeleteInsurancePolicy` is unchanged. Replace `GetVesselInsurance`:
```sql
-- name: GetVesselInsurance :one
-- The insurance policy linked to a vessel, for the permit show page. vessels + insurance_policies
-- are global (non-RLS). No rows when the vessel has no linked policy.
SELECT ip.insured_name, ip.provider, ip.policy_number, ip.effective_date, ip.expiry_date,
       ip.document_id, ip.liability_limit_cents, ip.vessel_name, ip.hull_id
FROM vessels v JOIN insurance_policies ip ON ip.id = v.insurance_policy_id
WHERE v.id = $1;
```

- [ ] **Step 3: The three granted-permit joins**

In `backend/queries/granted_permits.sql`, each of the three select lists that reads `ins.expiry_date AS insurance_expiry_date` (around lines 191, 223, 256) becomes:
```sql
       ins.effective_date AS insurance_effective_date, ins.expiry_date AS insurance_expiry_date,
       ins.document_id AS insurance_document_id, ins.liability_limit_cents AS insurance_liability_limit_cents,
       ins.vessel_name AS insurance_vessel_name, ins.hull_id AS insurance_hull_id
```
(keep the trailing comma logic: the original line ends the select list, so add the comma after `insurance_expiry_date` and none after `insurance_hull_id`).

- [ ] **Step 4: The usage-link gains the policy branch**

In `backend/queries/documents.sql`, replace `DocumentReferencedInTenant`:
```sql
-- name: DocumentReferencedInTenant :one
-- Usage-link authorization for the HM document-review download: true iff the document id is a value
-- in any of THIS tenant's applications' or permits' field_values (a single doc-id string, or one of
-- a multi-file array), OR it is the certificate of an insurance policy linked to a vessel used at
-- this tenant. RLS scopes the application and permit tables to the current tenant, so it can't
-- leak another municipality's references.
SELECT EXISTS (
  SELECT 1 FROM permit_applications pa, jsonb_each(pa.field_values) kv
  WHERE kv.value = to_jsonb($1::text) OR kv.value @> to_jsonb($1::text)
  UNION ALL
  SELECT 1 FROM permits pm, jsonb_each(pm.field_values) kv
  WHERE kv.value = to_jsonb($1::text) OR kv.value @> to_jsonb($1::text)
  UNION ALL
  SELECT 1 FROM insurance_policies ip
  JOIN vessels v ON v.insurance_policy_id = ip.id
  WHERE ip.document_id::text = $1 AND v.id IN (
    SELECT pa.vessel_id FROM permit_applications pa WHERE pa.vessel_id IS NOT NULL
    UNION
    SELECT pm_pa.vessel_id FROM permits pm
      JOIN permit_applications pm_pa ON pm_pa.id = pm.application_id
      WHERE pm_pa.vessel_id IS NOT NULL
  )
) AS referenced;
```

- [ ] **Step 5: Generate and see what breaks**

Run: `cd backend && sqlc generate && go build ./...`
Expected: sqlc succeeds; `go build` FAILS in `internal/vessels` (the `CreateInsurancePolicyParams` has new required fields) and `internal/applications` (row field names).

- [ ] **Step 6: The `Policy` DTO and its mappings**

In `backend/internal/vessels/service.go`, replace the `Policy` struct:
```go
type Policy struct {
	ID                        uuid.UUID
	InsuredName, Provider     string
	PolicyNumber              string
	EffectiveDate, ExpiryDate *string // YYYY-MM-DD or nil
	// The certificate the policy was read from (a document the owner holds), nil = none.
	DocumentID *uuid.UUID
	// Liability (protection and indemnity) limit each occurrence; nil = not stated.
	LiabilityLimitCents *int64
	VesselName, HullID  string
	AgentName, AgentPhone, AgentEmail string
}

// policyFrom builds the DTO from the columns every policy read selects.
func policyFrom(id uuid.UUID, insured, provider, number string, eff, exp pgtype.Date, doc pgtype.UUID, liability *int64, vessel, hull, agentName, agentPhone, agentEmail string) Policy {
	p := Policy{
		ID: id, InsuredName: insured, Provider: provider, PolicyNumber: number,
		EffectiveDate: fromPgDate(eff), ExpiryDate: fromPgDate(exp),
		LiabilityLimitCents: liability, VesselName: vessel, HullID: hull,
		AgentName: agentName, AgentPhone: agentPhone, AgentEmail: agentEmail,
	}
	if doc.Valid {
		d := uuid.UUID(doc.Bytes)
		p.DocumentID = &d
	}
	return p
}
```
Then each of the three reads (`ListPoliciesForUser`, `ListPolicies`, `PolicyByID`) builds its `Policy` with `policyFrom(r.ID, r.InsuredName, r.Provider, r.PolicyNumber, r.EffectiveDate, r.ExpiryDate, r.DocumentID, r.LiabilityLimitCents, r.VesselName, r.HullID, r.AgentName, r.AgentPhone, r.AgentEmail)`. (If `sqlc` emitted `LiabilityLimitCents` as `pgtype.Int8` instead of `*int64`, convert with a tiny helper; `emit_pointers_for_null_types: true` should give `*int64`.)

`CreatePolicy` and `UpdatePolicy` pass the new params:
```go
		DocumentID: toPgUUID(in.DocumentID), LiabilityLimitCents: in.LiabilityLimitCents,
		VesselName: in.VesselName, HullID: in.HullID,
		AgentName: in.AgentName, AgentPhone: in.AgentPhone, AgentEmail: in.AgentEmail,
```

- [ ] **Step 7: `PermitInsurance` carries the four record-relevant fields**

In `backend/internal/applications/permit_view.go`:
```go
// PermitInsurance is the insurance policy linked to the permit's vessel (read for the show page).
type PermitInsurance struct {
	InsuredName   string `json:"insuredName"`
	Provider      string `json:"provider"`
	PolicyNumber  string `json:"policyNumber"`
	EffectiveDate string `json:"effectiveDate"` // YYYY-MM-DD or ""
	ExpiryDate    string `json:"expiryDate"`    // YYYY-MM-DD or ""
	// The certificate (a document) the policy was read from, nil = none.
	DocumentID          *uuid.UUID `json:"documentId"`
	LiabilityLimitCents *int64     `json:"liabilityLimitCents"`
	VesselName          string     `json:"vesselName"`
	HullID              string     `json:"hullId"`
}
```
`insuranceFrom` takes four more args and sets them:
```go
func insuranceFrom(insured, provider, policyNo *string, effective, expiry pgtype.Date, doc pgtype.UUID, liability *int64, vessel, hull *string) *PermitInsurance {
	// ... existing body, then before the all-blank check:
	in.DocumentID = pgUUIDPtr(doc)
	in.LiabilityLimitCents = liability
	in.VesselName = s(vessel)
	in.HullID = s(hull)
```
Update its one caller (line ~231) with `r.InsuranceDocumentID, r.InsuranceLiabilityLimitCents, r.InsuranceVesselName, r.InsuranceHullID`, and the `enrichApplicationView` branch sets the same four from the `GetVesselInsurance` row (`ins.DocumentID` through `pgUUIDPtr`, `ins.LiabilityLimitCents`, `ins.VesselName`, `ins.HullID`). (The 3 generated row types may name the nullable text columns `*string` because of the LEFT JOIN; match whatever `gen` produced.)

- [ ] **Step 8: Build and run the existing suites that touch policies**

Run: `cd backend && go build ./... && go vet ./internal/vessels/ ./internal/applications/ && go test ./internal/vessels/ -timeout 600s`
Expected: builds; the vessels tests PASS.

- [ ] **Step 9: Commit**

```bash
git add backend/queries backend/internal/db/gen backend/internal/vessels backend/internal/applications
git commit -m "feat(insurance): the policy reads and writes carry the certificate and coverage columns

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: The API contract and the policy handlers

**Files:**
- Modify: `openapi/openapi.yaml`
- Modify: `backend/internal/api/vessel_handlers.go`, `backend/internal/api/application_handlers.go`, `backend/internal/api/auth_handlers.go`
- Modify: `web/src/auth/AuthProvider.tsx`, `web/src/test/server.ts`

- [ ] **Step 1: The schemas**

In `openapi/openapi.yaml`:

`InsurancePolicy` — add after `expiryDate`:
```yaml
        documentId: { type: string, format: uuid, nullable: true, description: "the certificate the policy was read from; the owner opens GET /documents/{id}, the harbormaster GET /admin/documents/{id}" }
        liabilityLimitCents: { type: integer, format: int64, nullable: true, description: "liability (P&I) limit each occurrence" }
        vesselName: { type: string, description: "the insured vessel as the certificate names it" }
        hullId: { type: string }
        agentName: { type: string }
        agentPhone: { type: string }
        agentEmail: { type: string }
```
`InsurancePolicyInput` — add the same seven, with `maxLength: 200` on each string and the description on `documentId`: "a document the caller owns; absent or null = no certificate".

`PermitInsurance` — add (optional, not in `required`):
```yaml
        documentId: { type: string, format: uuid, nullable: true }
        liabilityLimitCents: { type: integer, format: int64, nullable: true }
        vesselName: { type: string }
        hullId: { type: string }
```
New schemas (next to `InsurancePolicyInput`):
```yaml
    InsuranceExtractionFields:
      type: object
      description: "What the certificate states. A null value was not found."
      properties:
        insuredName: { type: string, nullable: true }
        provider: { type: string, nullable: true }
        policyNumber: { type: string, nullable: true }
        effectiveDate: { type: string, nullable: true, description: "YYYY-MM-DD" }
        expiryDate: { type: string, nullable: true, description: "YYYY-MM-DD" }
        liabilityLimitCents: { type: integer, format: int64, nullable: true }
        vesselName: { type: string, nullable: true }
        hullId: { type: string, nullable: true }
        agentName: { type: string, nullable: true }
        agentPhone: { type: string, nullable: true }
        agentEmail: { type: string, nullable: true }
    InsuranceExtraction:
      type: object
      description: "The draft read from an uploaded certificate (POST /insurance-policies/extract, multipart; not listed here). Nothing is saved: the person confirms with the policy routes."
      required: [documentId, readable, fields, notes]
      properties:
        documentId: { type: string, format: uuid, description: "the stored certificate, always set" }
        readable: { type: boolean, description: "false = the model could not read it; every field is null" }
        fields: { $ref: "#/components/schemas/InsuranceExtractionFields" }
        notes: { type: array, items: { type: string }, description: "plain sentences for the person" }
    MeFeatures:
      type: object
      required: [insuranceExtraction]
      properties:
        insuranceExtraction: { type: boolean, description: "the policy form can read a certificate of insurance (a Claude credential is configured)" }
```
`Me` — add `features` to `required` and the property:
```yaml
        features: { $ref: "#/components/schemas/MeFeatures" }
```
The 400 of `POST /insurance-policies` and of `PUT /insurance-policies/{id}` is today `{ description: bad request }` with no body (the generated `CreateInsurance400Response struct{}`). Give both a body, so the refusal can name the field (convention #9):
```yaml
        "400":
          description: bad request
          content:
            application/json:
              schema: { $ref: "#/components/schemas/ErrorResponse" }
```

- [ ] **Step 2: Generate**

Run: `make generate && cd backend && go build ./...`
Expected: generation succeeds; `go build` FAILS (`Me` needs `Features`).

- [ ] **Step 3: `Me.features`**

In `backend/internal/api/auth_handlers.go`, change `meFrom` to take the flag and set it:
```go
func meFrom(id *auth.Identity, insuranceExtraction bool) Me {
	// ... existing body; in the returned Me add:
		Features:        MeFeatures{InsuranceExtraction: insuranceExtraction},
```
Every caller passes `s.extraction != nil` (the field is added in Task 10; until then pass `false` and update in Task 10). `GetMe` becomes `GetMe200JSONResponse(meFrom(id, s.extraction != nil))` in Task 10.

- [ ] **Step 4: The policy mappers and the `documentId` ownership check**

In `backend/internal/api/vessel_handlers.go`:
```go
func policyToAPI(p vessels.Policy) InsurancePolicy {
	provider, number := p.Provider, p.PolicyNumber
	vessel, hull := p.VesselName, p.HullID
	an, ap, ae := p.AgentName, p.AgentPhone, p.AgentEmail
	return InsurancePolicy{
		Id:            p.ID,
		InsuredName:   p.InsuredName,
		Provider:      &provider,
		PolicyNumber:  &number,
		EffectiveDate: p.EffectiveDate,
		ExpiryDate:    p.ExpiryDate,
		DocumentId:          p.DocumentID,
		LiabilityLimitCents: p.LiabilityLimitCents,
		VesselName:          &vessel,
		HullId:              &hull,
		AgentName:           &an,
		AgentPhone:          &ap,
		AgentEmail:          &ae,
	}
}

func policyFromInput(b InsurancePolicyInput) vessels.Policy {
	p := vessels.Policy{InsuredName: b.InsuredName, EffectiveDate: b.EffectiveDate, ExpiryDate: b.ExpiryDate,
		DocumentID: b.DocumentId, LiabilityLimitCents: b.LiabilityLimitCents}
	str := func(dst *string, src *string) {
		if src != nil {
			*dst = strings.TrimSpace(*src)
		}
	}
	str(&p.Provider, b.Provider)
	str(&p.PolicyNumber, b.PolicyNumber)
	str(&p.VesselName, b.VesselName)
	str(&p.HullID, b.HullId)
	str(&p.AgentName, b.AgentName)
	str(&p.AgentPhone, b.AgentPhone)
	str(&p.AgentEmail, b.AgentEmail)
	return p
}

// policyInputRefusal names the first bad input of a policy body, or "" when it is fine. The
// certificate must be a document the caller owns (convention #6: the client never decides).
func (s *Server) policyInputRefusal(ctx context.Context, identityID uuid.UUID, b InsurancePolicyInput) (message, field string) {
	if strings.TrimSpace(b.InsuredName) == "" {
		return "Insured name is required.", "insuredName"
	}
	if b.LiabilityLimitCents != nil && *b.LiabilityLimitCents < 0 {
		return "The liability limit cannot be negative.", "liabilityLimitCents"
	}
	for _, f := range []struct {
		v    *string
		name string
	}{{b.Provider, "provider"}, {b.PolicyNumber, "policyNumber"}, {b.VesselName, "vesselName"}, {b.HullId, "hullId"}, {b.AgentName, "agentName"}, {b.AgentPhone, "agentPhone"}, {b.AgentEmail, "agentEmail"}} {
		if f.v != nil && len(*f.v) > 200 {
			return "This value is too long (200 characters at most).", f.name
		}
	}
	if b.DocumentId != nil {
		meta, err := s.documents.Meta(ctx, *b.DocumentId)
		if err != nil || meta.IdentityID != identityID {
			return "That certificate is not one of your documents.", "documentId"
		}
	}
	return "", ""
}
```
In `CreateInsurance` and `UpdateInsurance`, replace the `req.Body.InsuredName == ""` check with:
```go
	if req.Body == nil {
		return CreateInsurance400JSONResponse(ErrorResponse{Message: "A policy is required."}), nil
	}
	if msg, field := s.policyInputRefusal(ctx, id.IdentityID, *req.Body); msg != "" {
		return CreateInsurance400JSONResponse(ErrorResponse{Message: msg, Field: &field}), nil
	}
```
(`UpdateInsurance400JSONResponse` for the update; both exist after Step 1's 400 bodies were generated.) Add `"strings"` and `"context"` to the imports if missing. In the same two handlers, the `recordPersonal` detail maps gain the certificate: `"documentId": out.DocumentId` (nil when none) — the spec's feed note.

- [ ] **Step 5: `PermitInsurance` mapping**

In `backend/internal/api/application_handlers.go` (the `out.Insurance = &PermitInsurance{` block around line 431) add:
```go
			DocumentId:          rec.Insurance.DocumentID,
			LiabilityLimitCents: rec.Insurance.LiabilityLimitCents,
			VesselName:          strPtrIfSet(rec.Insurance.VesselName),
			HullId:              strPtrIfSet(rec.Insurance.HullID),
```
with, if no such helper exists in the package, at the bottom of the file:
```go
// strPtrIfSet returns a pointer to s, or nil when s is empty (an optional string field).
func strPtrIfSet(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
```

- [ ] **Step 6: The web `Me` type and the test default**

`web/src/auth/AuthProvider.tsx`, in `Me`:
```ts
  features?: { insuranceExtraction: boolean }; // what this deployment can do (see MeFeatures)
```
`web/src/test/server.ts`, in `defaultMe` add `features: { insuranceExtraction: false },`.

- [ ] **Step 7: Build and run the vessel e2e**

Run: `cd backend && go build ./... && go test ./internal/api/ -run 'TestVesselsE2E|TestAdminVesselsE2E' -timeout 900s` and `pnpm --filter web exec tsc --noEmit`
Expected: all PASS; tsc clean.

- [ ] **Step 8: Commit**

```bash
git add openapi/openapi.yaml backend/internal/api packages/core/src/generated web/src/auth/AuthProvider.tsx web/src/test/server.ts
git commit -m "feat(api): the policy contract carries the certificate and coverage; Me says what the deployment can do

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 5: `internal/insurance` — the types and the normalizer

**Files:**
- Create: `backend/internal/insurance/reader.go`, `backend/internal/insurance/normalize.go`, `backend/internal/insurance/normalize_test.go`

- [ ] **Step 1: The types**

`backend/internal/insurance/reader.go`:
```go
// Package insurance reads a certificate of insurance (a PDF or a photo) into a draft of the
// policy form. The reading is done by a CertificateReader (Claude; a fake in tests); the
// service stores the file, keeps the limits, and normalizes the answer. The person confirms:
// nothing here writes a policy.
package insurance

import (
	"context"
	"errors"
)

// ErrUnreadable means the file could not be read as a certificate: a broken or encrypted
// PDF, a model error, a refusal, or an answer that was not valid JSON. The upload is kept.
var ErrUnreadable = errors.New("the certificate could not be read")

// Input is the file the model reads: a PDF (at most MaxPages pages) or one image.
type Input struct {
	Bytes       []byte
	ContentType string // application/pdf, image/jpeg, image/png, image/webp
}

// RawAnswer is the model's answer, the shape of the JSON schema in claude.go. A nil pointer
// is "not found". Money is whole dollars.
type RawAnswer struct {
	IsProofOfInsurance    bool     `json:"isProofOfInsurance"`
	InsuredName           *string  `json:"insuredName"`
	Provider              *string  `json:"provider"`
	PolicyNumber          *string  `json:"policyNumber"`
	EffectiveDate         *string  `json:"effectiveDate"`
	ExpiryDate            *string  `json:"expiryDate"`
	LiabilityLimitDollars *float64 `json:"liabilityLimitDollars"`
	VesselName            *string  `json:"vesselName"`
	HullID                *string  `json:"hullId"`
	AgentName             *string  `json:"agentName"`
	AgentPhone            *string  `json:"agentPhone"`
	AgentEmail            *string  `json:"agentEmail"`
	Warnings              []string `json:"warnings"`
}

// Usage is what the call cost, from the response.
type Usage struct{ InputTokens, OutputTokens int64 }

// CertificateReader reads one certificate. ErrUnreadable (wrapped) for a failed read.
type CertificateReader interface {
	Read(ctx context.Context, in Input) (RawAnswer, Usage, error)
}

// Fields is the normalized draft of the policy form. A nil pointer is "not found".
type Fields struct {
	InsuredName, Provider, PolicyNumber     *string
	EffectiveDate, ExpiryDate               *string // YYYY-MM-DD
	LiabilityLimitCents                     *int64
	VesselName, HullID                      *string
	AgentName, AgentPhone, AgentEmail       *string
}

// Draft is what the person sees: the fields and the notes, or Readable false.
type Draft struct {
	Readable bool
	Fields   Fields
	Notes    []string
}

// FakeReader is the test double: it answers with Answer, or fails with Err.
type FakeReader struct {
	Answer RawAnswer
	Usage  Usage
	Err    error
	Calls  int
}

func (f *FakeReader) Read(_ context.Context, _ Input) (RawAnswer, Usage, error) {
	f.Calls++
	if f.Err != nil {
		return RawAnswer{}, Usage{}, f.Err
	}
	return f.Answer, f.Usage, nil
}
```

- [ ] **Step 2: The failing normalizer test**

`backend/internal/insurance/normalize_test.go`:
```go
package insurance

import (
	"strings"
	"testing"
	"time"
)

func sp(s string) *string { return &s }
func fp(f float64) *float64 { return &f }

func TestNormalizeCopiesAndConverts(t *testing.T) {
	today := time.Date(2026, 10, 22, 0, 0, 0, 0, time.UTC)
	d := Normalize(RawAnswer{
		IsProofOfInsurance: true,
		InsuredName:        sp("  JANE MARINER & ALEX BOATWRIGHT "),
		Provider:           sp("Harbor Mutual Insurance Company"),
		PolicyNumber:       sp("POL0000001"),
		EffectiveDate:      sp("2025-06-21"),
		ExpiryDate:         sp("Jun 21, 2026"),
		LiabilityLimitDollars: fp(500000),
		VesselName:         sp("Sea Breeze"),
		HullID:             sp("ABC12345D404"),
		AgentName:          sp("Bay State Agency"),
		AgentPhone:         sp("555-010-2883"),
		AgentEmail:         sp("agent@example.com"),
		Warnings:           []string{"The certificate lists two insured names."},
	}, today)
	if !d.Readable {
		t.Fatal("readable")
	}
	f := d.Fields
	if *f.InsuredName != "JANE MARINER & ALEX BOATWRIGHT" || *f.ExpiryDate != "2026-06-21" || *f.EffectiveDate != "2025-06-21" {
		t.Fatalf("fields: %+v", f)
	}
	if *f.LiabilityLimitCents != 50000000 {
		t.Fatalf("cents: %d", *f.LiabilityLimitCents)
	}
	if len(d.Notes) != 1 || d.Notes[0] != "The certificate lists two insured names." {
		t.Fatalf("notes: %v", d.Notes)
	}
}

func TestNormalizeNotes(t *testing.T) {
	today := time.Date(2026, 10, 22, 0, 0, 0, 0, time.UTC)
	d := Normalize(RawAnswer{IsProofOfInsurance: true, EffectiveDate: sp("2026-06-21"), ExpiryDate: sp("2025-06-21")}, today)
	if d.Fields.EffectiveDate == nil || d.Fields.ExpiryDate == nil || !hasNote(d, "look reversed") {
		t.Fatalf("reversed dates keep both + a note: %+v", d)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: sp("2024-06-10")}, today)
	if !hasNote(d, "expired on Jun 10, 2024") {
		t.Fatalf("expired note: %v", d.Notes)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, ExpiryDate: sp("sometime")}, today)
	if d.Fields.ExpiryDate != nil || !hasNote(d, "could not read the expiry date") {
		t.Fatalf("bad date → null + note: %+v", d)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, LiabilityLimitDollars: fp(-5)}, today)
	if d.Fields.LiabilityLimitCents != nil {
		t.Fatal("a negative limit is dropped")
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: sp(strings.Repeat("x", 300) + "\x00")}, today)
	if n := len(*d.Fields.InsuredName); n != 200 {
		t.Fatalf("cut to 200, NUL removed: %d", n)
	}
	d = Normalize(RawAnswer{IsProofOfInsurance: true, InsuredName: sp("   ")}, today)
	if d.Fields.InsuredName != nil {
		t.Fatal("blank is not found")
	}
}

func TestNormalizeNotACertificate(t *testing.T) {
	d := Normalize(RawAnswer{IsProofOfInsurance: false, InsuredName: sp("Jane")}, time.Now())
	if d.Readable || d.Fields.InsuredName != nil || !hasNote(d, "does not look like a certificate") {
		t.Fatalf("%+v", d)
	}
}

func TestUnreadableDraft(t *testing.T) {
	d := Unreadable()
	if d.Readable || len(d.Notes) != 1 || !strings.Contains(d.Notes[0], "could not read this certificate") {
		t.Fatalf("%+v", d)
	}
}

func hasNote(d Draft, s string) bool {
	for _, n := range d.Notes {
		if strings.Contains(n, s) {
			return true
		}
	}
	return false
}
```

- [ ] **Step 3: Run it to see it fail**

Run: `cd backend && go test ./internal/insurance/`
Expected: FAIL, `undefined: Normalize`.

- [ ] **Step 4: The normalizer**

`backend/internal/insurance/normalize.go`:
```go
package insurance

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// maxLen bounds every text field (the schema cannot: string constraints are not supported).
const maxLen = 200

// dateLayouts are the prints a certificate uses; the first is what the schema asks for.
var dateLayouts = []string{"2006-01-02", "Jan 2, 2006", "January 2, 2006", "01/02/2006", "1/2/2006", "2 Jan 2006", "02 Jan 2006"}

// Normalize turns the model's answer into the draft the person sees: trimmed, bounded,
// dates as YYYY-MM-DD, money in cents, plus the notes. today sets the "expired" note.
func Normalize(raw RawAnswer, today time.Time) Draft {
	if !raw.IsProofOfInsurance {
		return Draft{Notes: []string{"This does not look like a certificate of insurance. Type the details."}}
	}
	d := Draft{Readable: true}
	f := &d.Fields
	f.InsuredName = cleanText(raw.InsuredName)
	f.Provider = cleanText(raw.Provider)
	f.PolicyNumber = cleanText(raw.PolicyNumber)
	f.VesselName = cleanText(raw.VesselName)
	f.HullID = cleanText(raw.HullID)
	f.AgentName = cleanText(raw.AgentName)
	f.AgentPhone = cleanText(raw.AgentPhone)
	f.AgentEmail = cleanText(raw.AgentEmail)
	var note string
	f.EffectiveDate, note = cleanDate(raw.EffectiveDate, "effective date")
	d.Notes = appendNote(d.Notes, note)
	f.ExpiryDate, note = cleanDate(raw.ExpiryDate, "expiry date")
	d.Notes = appendNote(d.Notes, note)
	if raw.LiabilityLimitDollars != nil && *raw.LiabilityLimitDollars >= 0 && !math.IsInf(*raw.LiabilityLimitDollars, 0) && !math.IsNaN(*raw.LiabilityLimitDollars) {
		c := int64(math.Round(*raw.LiabilityLimitDollars * 100))
		f.LiabilityLimitCents = &c
	}
	if f.EffectiveDate != nil && f.ExpiryDate != nil && *f.ExpiryDate < *f.EffectiveDate {
		d.Notes = append(d.Notes, "The dates look reversed. Check them.")
	}
	if f.ExpiryDate != nil {
		if exp, err := time.Parse("2006-01-02", *f.ExpiryDate); err == nil && exp.Before(today.Truncate(24*time.Hour)) {
			d.Notes = append(d.Notes, "This certificate expired on "+exp.Format("Jan 2, 2006")+".")
		}
	}
	for _, w := range raw.Warnings {
		if t := strings.TrimSpace(w); t != "" {
			d.Notes = append(d.Notes, cut(t, 300))
		}
	}
	return d
}

// Unreadable is the draft for a read that failed: nothing found, one note.
func Unreadable() Draft {
	return Draft{Notes: []string{"We could not read this certificate. Type the details."}}
}

func cleanText(p *string) *string {
	if p == nil {
		return nil
	}
	s := strings.ToValidUTF8(strings.ReplaceAll(*p, "\x00", ""), "")
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return nil
	}
	s = cut(s, maxLen)
	return &s
}

// cleanDate parses the model's date in any accepted print; invalid → nil + a note.
func cleanDate(p *string, what string) (*string, string) {
	if p == nil || strings.TrimSpace(*p) == "" {
		return nil, ""
	}
	s := strings.TrimSpace(*p)
	for _, l := range dateLayouts {
		if t, err := time.Parse(l, s); err == nil {
			out := t.Format("2006-01-02")
			return &out, ""
		}
	}
	return nil, fmt.Sprintf("We could not read the %s (%q). Check it.", what, cut(s, 40))
}

func cut(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func appendNote(notes []string, n string) []string {
	if n == "" {
		return notes
	}
	return append(notes, n)
}
```

- [ ] **Step 5: Run the tests**

Run: `cd backend && go test ./internal/insurance/`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/insurance
git commit -m "feat(insurance): the reader types and the draft normalizer

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 6: The PDF page trim

**Files:**
- Create: `backend/internal/insurance/pdf.go`, `backend/internal/insurance/pdf_test.go`

- [ ] **Step 1: The failing test**

`backend/internal/insurance/pdf_test.go`:
```go
package insurance

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/pdfcpu/pdfcpu/pkg/api"
)

// minimalPDF writes an uncompressed PDF with n blank pages and a correct xref table.
func minimalPDF(n int) []byte {
	var b bytes.Buffer
	var offsets []int
	w := func(s string) { b.WriteString(s) }
	obj := func(s string) { offsets = append(offsets, b.Len()); w(s) }
	w("%PDF-1.4\n")
	obj("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n")
	kids := ""
	for i := 0; i < n; i++ {
		kids += fmt.Sprintf("%d 0 R ", 3+i)
	}
	obj(fmt.Sprintf("2 0 obj << /Type /Pages /Kids [ %s] /Count %d >> endobj\n", kids, n))
	for i := 0; i < n; i++ {
		obj(fmt.Sprintf("%d 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n", 3+i))
	}
	xref := b.Len()
	w(fmt.Sprintf("xref\n0 %d\n0000000000 65535 f \n", len(offsets)+1))
	for _, o := range offsets {
		w(fmt.Sprintf("%010d 00000 n \n", o))
	}
	w(fmt.Sprintf("trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(offsets)+1, xref))
	return b.Bytes()
}

func TestPrepareForModelTrimsLongPDFs(t *testing.T) {
	ctx := context.Background()
	short := minimalPDF(2)
	out, trimmed, err := PrepareForModel(ctx, short, "application/pdf")
	if err != nil || trimmed || !bytes.Equal(out, short) {
		t.Fatalf("a 2-page PDF is sent as is: trimmed=%v err=%v", trimmed, err)
	}
	long := minimalPDF(10)
	out, trimmed, err = PrepareForModel(ctx, long, "application/pdf")
	if err != nil || !trimmed {
		t.Fatalf("a 10-page PDF is trimmed: trimmed=%v err=%v", trimmed, err)
	}
	n, err := api.PageCount(ctx, bytes.NewReader(out), pdfConf())
	if err != nil || n != MaxPages {
		t.Fatalf("trimmed copy has %d pages (%v), want %d", n, err, MaxPages)
	}
}

func TestPrepareForModelImagesPassThrough(t *testing.T) {
	img := []byte{0xff, 0xd8, 0xff, 0xe0, 1, 2, 3}
	out, trimmed, err := PrepareForModel(context.Background(), img, "image/jpeg")
	if err != nil || trimmed || !bytes.Equal(out, img) {
		t.Fatalf("an image is sent as is: %v %v", trimmed, err)
	}
}

func TestPrepareForModelRefusesABrokenPDF(t *testing.T) {
	_, _, err := PrepareForModel(context.Background(), []byte("%PDF-1.4 not really a pdf"), "application/pdf")
	if !errors.Is(err, ErrUnreadable) {
		t.Fatalf("want ErrUnreadable, got %v", err)
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/insurance/ -run TestPrepareForModel`
Expected: FAIL, `undefined: PrepareForModel`.

- [ ] **Step 3: The trim**

`backend/internal/insurance/pdf.go`:
```go
package insurance

import (
	"bytes"
	"context"
	"fmt"

	"github.com/pdfcpu/pdfcpu/pkg/api"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/model"
)

// MaxPages is the most pages the model reads. A certificate states its facts on the first
// page; the full policy wording behind it is not worth the tokens.
const MaxPages = 4

// pdfConf is pdfcpu's relaxed configuration: a certificate from a carrier's print system is
// often not a strict PDF, and we only count and copy pages.
func pdfConf() *model.Configuration {
	c := model.NewDefaultConfiguration()
	c.ValidationMode = model.ValidationRelaxed
	return c
}

// PrepareForModel returns the bytes the model reads. An image passes through. A PDF is
// counted and, over MaxPages, trimmed to pages 1..MaxPages (trimmed = true). A PDF pdfcpu
// cannot open (broken, encrypted) is ErrUnreadable.
func PrepareForModel(ctx context.Context, data []byte, contentType string) (out []byte, trimmed bool, err error) {
	if contentType != "application/pdf" {
		return data, false, nil
	}
	n, err := api.PageCount(ctx, bytes.NewReader(data), pdfConf())
	if err != nil {
		return nil, false, fmt.Errorf("%w: page count: %v", ErrUnreadable, err)
	}
	if n <= MaxPages {
		return data, false, nil
	}
	var buf bytes.Buffer
	if err := api.Trim(ctx, bytes.NewReader(data), &buf, []string{fmt.Sprintf("1-%d", MaxPages)}, pdfConf()); err != nil {
		return nil, false, fmt.Errorf("%w: trim: %v", ErrUnreadable, err)
	}
	return buf.Bytes(), true, nil
}
```

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/insurance/`
Expected: PASS. If `go.mod` lost pdfcpu in Task 1, `go mod tidy` now.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/insurance backend/go.mod backend/go.sum
git commit -m "feat(insurance): read at most the first four pages of a certificate

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 7: The limits

**Files:**
- Create: `backend/internal/insurance/limits.go`, `backend/internal/insurance/limits_test.go`

- [ ] **Step 1: The failing test**

`backend/internal/insurance/limits_test.go`:
```go
package insurance

import (
	"strings"
	"testing"
)

func TestLimitsExceeded(t *testing.T) {
	l := DefaultLimits
	if k := l.Exceeded(4, 10, 100); k != LimitNone {
		t.Fatalf("under every limit: %v", k)
	}
	if k := l.Exceeded(5, 10, 100); k != LimitPersonDay {
		t.Fatalf("5 today: %v", k)
	}
	if k := l.Exceeded(2, 15, 100); k != LimitPersonMonth {
		t.Fatalf("15 this month: %v", k)
	}
	if k := l.Exceeded(0, 0, 200); k != LimitDeployment {
		t.Fatalf("200 for the deployment: %v", k)
	}
	l.PerDeploymentPerDay = 0
	if k := l.Exceeded(0, 0, 1_000_000); k != LimitNone {
		t.Fatalf("0 = no deployment cap: %v", k)
	}
}

func TestLimitMessage(t *testing.T) {
	for k, want := range map[LimitKind]string{
		LimitPersonDay:   "today's limit",
		LimitPersonMonth: "this month's limit",
		LimitDeployment:  "busy today",
	} {
		if m := LimitMessage(k); !strings.Contains(m, want) || !strings.HasSuffix(m, ".") {
			t.Fatalf("%v: %q", k, m)
		}
	}
	if LimitMessage(LimitNone) != "" {
		t.Fatal("no limit, no message")
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/insurance/ -run 'TestLimits|TestLimitMessage'`
Expected: FAIL, `undefined: DefaultLimits`.

- [ ] **Step 3: The limits**

`backend/internal/insurance/limits.go`:
```go
package insurance

// Limits bound how many certificates are read. A person rarely needs more than one or two a
// year; the limits are a cost bound, not a security rule. 0 for the deployment = no cap.
type Limits struct {
	PerPersonPerDay     int
	PerPersonPer30Days  int
	PerDeploymentPerDay int
}

// DefaultLimits is the spec's table: 5 a day and 15 in 30 days per person, 200 a day for the
// whole deployment (INSURANCE_EXTRACTION_DAILY_CAP).
var DefaultLimits = Limits{PerPersonPerDay: 5, PerPersonPer30Days: 15, PerDeploymentPerDay: 200}

// LimitKind says which limit a request hit.
type LimitKind int

const (
	LimitNone LimitKind = iota
	LimitPersonDay
	LimitPersonMonth
	LimitDeployment
)

// Exceeded compares the counts so far (this person today, this person in 30 days, everyone
// today) with the limits. The person's limits are checked first, so the message names the
// person's own use when both apply.
func (l Limits) Exceeded(personDay, personMonth, deploymentDay int64) LimitKind {
	switch {
	case l.PerPersonPerDay > 0 && personDay >= int64(l.PerPersonPerDay):
		return LimitPersonDay
	case l.PerPersonPer30Days > 0 && personMonth >= int64(l.PerPersonPer30Days):
		return LimitPersonMonth
	case l.PerDeploymentPerDay > 0 && deploymentDay >= int64(l.PerDeploymentPerDay):
		return LimitDeployment
	}
	return LimitNone
}

// LimitMessage is the sentence the person reads (convention #9).
func LimitMessage(k LimitKind) string {
	switch k {
	case LimitPersonDay:
		return "You have reached today's limit for reading certificates. Type the details, or try again tomorrow."
	case LimitPersonMonth:
		return "You have reached this month's limit for reading certificates. Type the details."
	case LimitDeployment:
		return "Certificate reading is busy today. Type the details, or try again tomorrow."
	}
	return ""
}

// LimitError is the refusal a handler maps to 429.
type LimitError struct{ Kind LimitKind }

func (e *LimitError) Error() string { return LimitMessage(e.Kind) }
```

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/insurance/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/insurance
git commit -m "feat(insurance): the reading limits and their sentences

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 8: The Claude reader

**Files:**
- Create: `backend/internal/insurance/claude.go`, `backend/internal/insurance/claude_test.go`

- [ ] **Step 1: The failing contract test**

`backend/internal/insurance/claude_test.go` — a fake HTTP server stands in for the API, the same pattern as `finance/stripe_v2_test.go`:
```go
package insurance

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// apiServer answers POST /v1/messages with the given JSON body and keeps the request.
func apiServer(t *testing.T, status int, body string) (*httptest.Server, *map[string]any) {
	t.Helper()
	var got map[string]any
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Errorf("path %s", r.URL.Path)
		}
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &got)
		got["_beta_header"] = r.Header.Get("anthropic-beta") // "" = the GA endpoint, no beta
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(ts.Close)
	return ts, &got
}

const answerJSON = `{"isProofOfInsurance":true,"insuredName":"JANE MARINER","provider":"Harbor Mutual Insurance Company","policyNumber":"POL0000001","effectiveDate":"2025-06-21","expiryDate":"2026-06-21","liabilityLimitDollars":500000,"vesselName":null,"hullId":"ABC12345D404","agentName":"Bay State Agency","agentPhone":"555-010-2883","agentEmail":null,"warnings":[]}`

func message(stop, text string) string {
	t, _ := json.Marshal(text)
	return `{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-5","content":[{"type":"text","text":` + string(t) + `}],"stop_reason":"` + stop + `","stop_sequence":null,"usage":{"input_tokens":9000,"output_tokens":300}}`
}

func TestClaudeReaderRequestAndAnswer(t *testing.T) {
	ts, got := apiServer(t, 200, message("end_turn", answerJSON))
	r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
	raw, usage, err := r.Read(context.Background(), Input{Bytes: []byte("%PDF-1.4 x"), ContentType: "application/pdf"})
	if err != nil {
		t.Fatal(err)
	}
	if !raw.IsProofOfInsurance || *raw.PolicyNumber != "POL0000001" || *raw.LiabilityLimitDollars != 500000 || raw.VesselName != nil {
		t.Fatalf("answer: %+v", raw)
	}
	if usage.InputTokens != 9000 || usage.OutputTokens != 300 {
		t.Fatalf("usage: %+v", usage)
	}
	req := *got
	if req["model"] != "claude-opus-5-5" || req["max_tokens"] != float64(4096) {
		t.Fatalf("model/max_tokens: %v %v", req["model"], req["max_tokens"])
	}
	oc := req["output_config"].(map[string]any)
	if oc["effort"] != "low" {
		t.Fatalf("effort: %v", oc["effort"])
	}
	schema := oc["format"].(map[string]any)["schema"].(map[string]any)
	if schema["additionalProperties"] != false || len(schema["required"].([]any)) != 13 {
		t.Fatalf("schema: %v", schema)
	}
	if _, has := req["thinking"]; has {
		t.Fatal("thinking is left at the model's default")
	}
	if req["_beta_header"] != "" {
		t.Fatalf("no beta header on the GA endpoint, got %q", req["_beta_header"])
	}
	sys := req["system"]
	if s, ok := sys.(string); !ok || !strings.Contains(s, "certificate of insurance") {
		t.Fatalf("system prompt: %v", sys)
	}
	msgs := req["messages"].([]any)
	content := msgs[0].(map[string]any)["content"].([]any)
	doc := content[0].(map[string]any)
	if doc["type"] != "document" || doc["source"].(map[string]any)["media_type"] != "application/pdf" {
		t.Fatalf("first block is the PDF: %v", doc)
	}
	if content[1].(map[string]any)["type"] != "text" {
		t.Fatal("then the instruction")
	}
}

func TestClaudeReaderSendsAnImageBlock(t *testing.T) {
	ts, got := apiServer(t, 200, message("end_turn", answerJSON))
	r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
	if _, _, err := r.Read(context.Background(), Input{Bytes: []byte{1, 2}, ContentType: "image/jpeg"}); err != nil {
		t.Fatal(err)
	}
	content := (*got)["messages"].([]any)[0].(map[string]any)["content"].([]any)
	img := content[0].(map[string]any)
	if img["type"] != "image" || img["source"].(map[string]any)["media_type"] != "image/jpeg" {
		t.Fatalf("image block: %v", img)
	}
}

func TestClaudeReaderFailures(t *testing.T) {
	cases := map[string]struct {
		status int
		body   string
	}{
		"cut at max_tokens":  {200, message("max_tokens", `{"isProofOfInsurance":true`)},
		"refusal":            {200, message("refusal", "")},
		"not json":           {200, message("end_turn", "I cannot read this.")},
		"api error":          {500, `{"type":"error","error":{"type":"api_error","message":"boom"}}`},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			ts, _ := apiServer(t, c.status, c.body)
			r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
			_, _, err := r.Read(context.Background(), Input{Bytes: []byte("x"), ContentType: "application/pdf"})
			if !errors.Is(err, ErrUnreadable) {
				t.Fatalf("want ErrUnreadable, got %v", err)
			}
		})
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/insurance/ -run TestClaudeReader`
Expected: FAIL, `undefined: NewClaudeReader`.

- [ ] **Step 3: The reader**

`backend/internal/insurance/claude.go`:
```go
package insurance

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/anthropics/anthropic-sdk-go"
	"github.com/anthropics/anthropic-sdk-go/option"
)

// ClaudeReader reads a certificate with one Messages API call and a strict JSON schema
// (structured outputs). The client is built with NO credential of our own: the SDK resolves
// it from the environment (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or Workload Identity
// Federation), so moving to federation later is a change of env vars, not of code.
type ClaudeReader struct {
	client anthropic.Client
	model  string
}

// readTimeout bounds one call. A certificate takes a few seconds.
const readTimeout = 60 * time.Second

// maxOutputTokens leaves room for the model's thinking (it counts against the limit on
// Opus 5.5) plus the small JSON answer.
const maxOutputTokens = 4096

// NewClaudeReader builds the production reader. baseURL and apiKey are for tests only:
// pass "" for both in production so the SDK's own credential chain applies.
func NewClaudeReader(model, baseURL, apiKey string) *ClaudeReader {
	opts := []option.RequestOption{option.WithRequestTimeout(readTimeout), option.WithMaxRetries(1)}
	if baseURL != "" {
		opts = append(opts, option.WithBaseURL(baseURL))
	}
	if apiKey != "" {
		opts = append(opts, option.WithAPIKey(apiKey))
	}
	return &ClaudeReader{client: anthropic.NewClient(opts...), model: model}
}

// systemPrompt is frozen: no dates or ids in it, so it is cache-stable if it ever grows.
const systemPrompt = `You read a certificate of insurance for a boat (a marine insurance certificate, an ACORD certificate, or an insurance ID card) and copy the policy details into JSON for a harbor permit form.

Rules:
- Copy values exactly as printed. Do not guess. A value that is not on the document is null.
- insuredName: every named insured, joined with " & " when there are several.
- provider: the insurance company that affords coverage (not the agent or broker).
- effectiveDate and expiryDate: the policy period, as YYYY-MM-DD. Never the certificate's issue date.
- liabilityLimitDollars: the liability (protection and indemnity, bodily injury and property damage) limit each occurrence, as a number of whole dollars. Not the hull value, not medical payments, not towing.
- vesselName and hullId: the insured vessel's name and hull identification number (HIN), when printed.
- agentName, agentPhone, agentEmail: the producer or agent contact.
- isProofOfInsurance: false when the document is not a proof of insurance (a bill, a letter, an unrelated file). Then every other field is null.
- warnings: at most three short sentences the boat owner should see, for example when several insured names are listed, when a limit is given per person rather than per occurrence, or when the document is only partly legible. Otherwise an empty array.`

// userPrompt is the short instruction after the document block.
const userPrompt = "Read this certificate of insurance and answer with the JSON fields."

// answerSchema is the structured-outputs schema. Every field is required and nullable
// through anyOf; the restrictions forbid string and number constraints, so lengths and
// signs are checked in Normalize.
func answerSchema() map[string]any {
	nullable := func(t string, extra map[string]any) map[string]any {
		s := map[string]any{"type": t}
		for k, v := range extra {
			s[k] = v
		}
		return map[string]any{"anyOf": []any{s, map[string]any{"type": "null"}}}
	}
	props := map[string]any{
		"isProofOfInsurance":    map[string]any{"type": "boolean"},
		"insuredName":           nullable("string", nil),
		"provider":              nullable("string", nil),
		"policyNumber":          nullable("string", nil),
		"effectiveDate":         nullable("string", map[string]any{"format": "date"}),
		"expiryDate":            nullable("string", map[string]any{"format": "date"}),
		"liabilityLimitDollars": nullable("number", nil),
		"vesselName":            nullable("string", nil),
		"hullId":                nullable("string", nil),
		"agentName":             nullable("string", nil),
		"agentPhone":            nullable("string", nil),
		"agentEmail":            nullable("string", nil),
		"warnings":              map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
	}
	required := make([]string, 0, len(props))
	for k := range props {
		required = append(required, k)
	}
	return map[string]any{"type": "object", "additionalProperties": false, "properties": props, "required": required}
}

// Read sends the document and decodes the JSON answer. Any failure is ErrUnreadable with
// the cause for the log; the answer text is never logged (it holds personal data).
func (r *ClaudeReader) Read(ctx context.Context, in Input) (RawAnswer, Usage, error) {
	ctx, cancel := context.WithTimeout(ctx, readTimeout)
	defer cancel()
	b64 := base64.StdEncoding.EncodeToString(in.Bytes)
	var first anthropic.ContentBlockParamUnion
	if in.ContentType == "application/pdf" {
		first = anthropic.NewDocumentBlock(anthropic.Base64PDFSourceParam{Data: b64})
	} else {
		first = anthropic.NewImageBlockBase64(in.ContentType, b64)
	}
	msg, err := r.client.Messages.New(ctx, anthropic.MessageNewParams{
		Model:     anthropic.Model(r.model),
		MaxTokens: maxOutputTokens,
		System:    []anthropic.TextBlockParam{{Text: systemPrompt}},
		Messages:  []anthropic.MessageParam{anthropic.NewUserMessage(first, anthropic.NewTextBlock(userPrompt))},
		OutputConfig: anthropic.OutputConfigParam{
			Effort: anthropic.OutputConfigEffortLow,
			Format: anthropic.JSONOutputFormatParam{Schema: answerSchema()},
		},
	})
	if err != nil {
		return RawAnswer{}, Usage{}, fmt.Errorf("%w: %v", ErrUnreadable, summarizeAPIError(err))
	}
	usage := Usage{InputTokens: msg.Usage.InputTokens, OutputTokens: msg.Usage.OutputTokens}
	switch msg.StopReason {
	case anthropic.StopReasonMaxTokens:
		return RawAnswer{}, usage, fmt.Errorf("%w: the answer was cut at max_tokens", ErrUnreadable)
	case anthropic.StopReasonRefusal:
		return RawAnswer{}, usage, fmt.Errorf("%w: the model refused", ErrUnreadable)
	}
	var text string
	for _, block := range msg.Content {
		if tb, ok := block.AsAny().(anthropic.TextBlock); ok {
			text += tb.Text
		}
	}
	var raw RawAnswer
	if err := json.Unmarshal([]byte(strings.TrimSpace(text)), &raw); err != nil {
		return RawAnswer{}, usage, fmt.Errorf("%w: the answer was not JSON", ErrUnreadable)
	}
	return raw, usage, nil
}

// summarizeAPIError keeps the error class and status, never a body.
func summarizeAPIError(err error) string {
	var apiErr *anthropic.Error
	if errorsAs(err, &apiErr) {
		return fmt.Sprintf("api error %d", apiErr.StatusCode)
	}
	return "request failed"
}
```
Add at the bottom (so `errors` is imported once):
```go
func errorsAs(err error, target **anthropic.Error) bool { return errors.As(err, target) }
```
with `"errors"` in the imports. If `System` does not accept `[]anthropic.TextBlockParam` in v1.84, check `go doc anthropic.MessageNewParams System` and use the documented type. If `msg.Content[i].AsAny()` returns `anthropic.TextBlock` by value as the README shows, the type switch above is right.

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/insurance/ -run TestClaudeReader -v`
Expected: PASS. If the "system prompt" assertion fails because the SDK sends `system` as an array of blocks, change the test to accept either form (`case []any:` read `[0]["text"]`).

- [ ] **Step 5: Commit**

```bash
git add backend/internal/insurance backend/go.mod backend/go.sum
git commit -m "feat(insurance): read a certificate with Claude through a strict JSON schema

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 9: The extraction service

**Files:**
- Create: `backend/internal/insurance/service.go`, `backend/internal/insurance/service_test.go`

- [ ] **Step 1: The failing service test** (DB-backed, like `internal/profile`'s tests; it needs an identity row)

`backend/internal/insurance/service_test.go`:
```go
package insurance

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
	"github.com/arelenglish/harbor_master/backend/internal/storage"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

func newTestService(t *testing.T, reader CertificateReader) (*Service, uuid.UUID, *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatal(err)
	}
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(superPool.Close)
	var iid uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('svc@x.test','active') RETURNING id`).Scan(&iid); err != nil {
		t.Fatal(err)
	}
	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)
	store := db.NewStore(appPool)
	blob, err := storage.New(config.Config{StagingDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewService(store, documents.NewService(store, blob), reader, "claude-test")
	return svc, iid, superPool
}

func TestExtractStoresReadsAndRecords(t *testing.T) {
	fake := &FakeReader{Answer: RawAnswer{IsProofOfInsurance: true, PolicyNumber: sp("POL0000001"), ExpiryDate: sp("2099-01-01")}, Usage: Usage{InputTokens: 9000, OutputTokens: 300}}
	svc, iid, pool := newTestService(t, fake)
	res, err := svc.Extract(context.Background(), iid, Upload{Filename: "coi.pdf", ContentType: "application/pdf", Bytes: minimalPDF(1)})
	if err != nil {
		t.Fatal(err)
	}
	if res.DocumentID == uuid.Nil || !res.Draft.Readable || *res.Draft.Fields.PolicyNumber != "POL0000001" {
		t.Fatalf("%+v", res)
	}
	var status string
	var in, out int
	if err := pool.QueryRow(context.Background(), `SELECT status, input_tokens, output_tokens FROM insurance_extractions WHERE identity_id=$1`, iid).Scan(&status, &in, &out); err != nil {
		t.Fatal(err)
	}
	if status != "ok" || in != 9000 || out != 300 {
		t.Fatalf("row: %s %d %d", status, in, out)
	}
}

func TestExtractFailedReadKeepsTheDocument(t *testing.T) {
	fake := &FakeReader{Err: errors.New("boom")}
	svc, iid, pool := newTestService(t, fake)
	res, err := svc.Extract(context.Background(), iid, Upload{Filename: "coi.pdf", ContentType: "application/pdf", Bytes: minimalPDF(1)})
	if err != nil {
		t.Fatalf("a failed read is a 200 draft, not an error: %v", err)
	}
	if res.Readable() || res.DocumentID == uuid.Nil {
		t.Fatalf("%+v", res)
	}
	var status, e string
	if err := pool.QueryRow(context.Background(), `SELECT status, error FROM insurance_extractions WHERE identity_id=$1`, iid).Scan(&status, &e); err != nil {
		t.Fatal(err)
	}
	if status != "failed" || e == "" {
		t.Fatalf("row: %s %q", status, e)
	}
}

func TestExtractRefusals(t *testing.T) {
	fake := &FakeReader{Answer: RawAnswer{IsProofOfInsurance: true}}
	svc, iid, pool := newTestService(t, fake)
	ctx := context.Background()
	if _, err := svc.Extract(ctx, iid, Upload{Filename: "a.heic", ContentType: "image/heic", Bytes: []byte{1}}); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("heic: %v", err)
	}
	if _, err := svc.Extract(ctx, iid, Upload{Filename: "a.pdf", ContentType: "application/pdf", Bytes: make([]byte, MaxUploadBytes+1)}); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("too large: %v", err)
	}
	// Five reads today → the sixth is refused, and no row is written for it.
	svc.Limits = Limits{PerPersonPerDay: 5, PerPersonPer30Days: 15, PerDeploymentPerDay: 0}
	for i := 0; i < 5; i++ {
		if _, err := svc.Extract(ctx, iid, Upload{Filename: "a.pdf", ContentType: "application/pdf", Bytes: minimalPDF(1)}); err != nil {
			t.Fatal(err)
		}
	}
	var le *LimitError
	_, err := svc.Extract(ctx, iid, Upload{Filename: "a.pdf", ContentType: "application/pdf", Bytes: minimalPDF(1)})
	if !errors.As(err, &le) || le.Kind != LimitPersonDay {
		t.Fatalf("sixth: %v", err)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM insurance_extractions WHERE identity_id=$1`, iid).Scan(&n)
	if n != 5 || fake.Calls != 5 {
		t.Fatalf("rows %d calls %d", n, fake.Calls)
	}
	// Backdate them a week: the day limit clears, the 30-day limit holds at 15.
	if _, err := pool.Exec(ctx, `UPDATE insurance_extractions SET created_at = now() - interval '7 days'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO insurance_extractions (identity_id, model, status, created_at)
		SELECT $1, 'm', 'ok', now() - interval '3 days' FROM generate_series(1, 10)`, iid); err != nil {
		t.Fatal(err)
	}
	_, err = svc.Extract(ctx, iid, Upload{Filename: "a.pdf", ContentType: "application/pdf", Bytes: minimalPDF(1)})
	if !errors.As(err, &le) || le.Kind != LimitPersonMonth {
		t.Fatalf("month: %v", err)
	}
	// The deployment cap counts everyone.
	svc.Limits = Limits{PerPersonPerDay: 0, PerPersonPer30Days: 0, PerDeploymentPerDay: 1}
	if _, err := pool.Exec(ctx, `UPDATE insurance_extractions SET created_at = now() - interval '7 days'`); err != nil {
		t.Fatal(err)
	}
	var other uuid.UUID
	_ = pool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('other@x.test','active') RETURNING id`).Scan(&other)
	if _, err := pool.Exec(ctx, `INSERT INTO insurance_extractions (identity_id, model, status) VALUES ($1,'m','ok')`, other); err != nil {
		t.Fatal(err)
	}
	_, err = svc.Extract(ctx, iid, Upload{Filename: "a.pdf", ContentType: "application/pdf", Bytes: minimalPDF(1)})
	if !errors.As(err, &le) || le.Kind != LimitDeployment {
		t.Fatalf("deployment: %v", err)
	}
	_ = time.Now
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && go test ./internal/insurance/ -run TestExtract -timeout 300s`
Expected: FAIL, `undefined: NewService`.

- [ ] **Step 3: The service**

`backend/internal/insurance/service.go`:
```go
package insurance

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
)

// MaxUploadBytes caps a certificate upload (10 MB): a certificate is a few pages or one photo.
const MaxUploadBytes int64 = 10 << 20

var (
	ErrUnsupported = errors.New("unsupported certificate type")
	ErrTooLarge    = errors.New("certificate too large")
)

// readableTypes are what the model takes. HEIC is accepted by the document store but not
// by the model; the web's accept list makes an iPhone convert it to JPEG.
var readableTypes = map[string]bool{
	"application/pdf": true, "image/jpeg": true, "image/png": true, "image/webp": true,
}

// Upload is the file as received.
type Upload struct {
	Filename    string
	ContentType string
	Bytes       []byte
}

// Result is the stored certificate and the draft.
type Result struct {
	DocumentID uuid.UUID
	Draft      Draft
}

// Readable is a shorthand for the tests.
func (r Result) Readable() bool { return r.Draft.Readable }

// Service reads certificates: stores the file, keeps the limits, calls the reader, records
// the call, normalizes the answer.
type Service struct {
	store  *db.Store
	docs   *documents.Service
	reader CertificateReader
	Model  string // recorded on each row
	Limits Limits
	now    func() time.Time
}

func NewService(store *db.Store, docs *documents.Service, reader CertificateReader, model string) *Service {
	return &Service{store: store, docs: docs, reader: reader, Model: model, Limits: DefaultLimits, now: time.Now}
}

// Extract runs the spec's steps 2 to 6: type and size, the limits, store, trim, read, record,
// normalize. A failed read is NOT an error: it returns an unreadable draft with the document
// kept, and the row says "failed". Errors are only the refusals (ErrUnsupported, ErrTooLarge,
// *LimitError) and a store failure.
func (s *Service) Extract(ctx context.Context, identityID uuid.UUID, up Upload) (Result, error) {
	ct := cleanContentType(up.ContentType)
	if !readableTypes[ct] {
		return Result{}, ErrUnsupported
	}
	if int64(len(up.Bytes)) > MaxUploadBytes {
		return Result{}, ErrTooLarge
	}
	if k, err := s.checkLimits(ctx, identityID); err != nil {
		return Result{}, err
	} else if k != LimitNone {
		return Result{}, &LimitError{Kind: k}
	}
	doc, err := s.docs.Upload(ctx, identityID, nil, up.Filename, ct, int64(len(up.Bytes)), "", bytes.NewReader(up.Bytes))
	if err != nil {
		return Result{}, fmt.Errorf("store the certificate: %w", err)
	}
	res := Result{DocumentID: doc.ID}

	modelBytes, trimmed, prepErr := PrepareForModel(ctx, up.Bytes, ct)
	if prepErr != nil {
		s.record(ctx, identityID, doc.ID, "failed", Usage{}, 0, prepErr)
		res.Draft = Unreadable()
		return res, nil
	}
	started := s.now()
	raw, usage, readErr := s.reader.Read(ctx, Input{Bytes: modelBytes, ContentType: ct})
	elapsed := s.now().Sub(started)
	if readErr != nil {
		s.record(ctx, identityID, doc.ID, "failed", usage, elapsed, readErr)
		res.Draft = Unreadable()
		return res, nil
	}
	s.record(ctx, identityID, doc.ID, "ok", usage, elapsed, nil)
	res.Draft = Normalize(raw, s.now().UTC())
	if trimmed {
		res.Draft.Notes = append(res.Draft.Notes, fmt.Sprintf("Only the first %d pages were read.", MaxPages))
	}
	return res, nil
}

// checkLimits counts this person's reads today and in 30 days, and everyone's today.
func (s *Service) checkLimits(ctx context.Context, identityID uuid.UUID) (LimitKind, error) {
	q := s.store.Queries()
	now := s.now()
	day := pgtype.Timestamptz{Time: now.Add(-24 * time.Hour), Valid: true}
	month := pgtype.Timestamptz{Time: now.Add(-30 * 24 * time.Hour), Valid: true}
	personDay, err := q.CountInsuranceExtractionsForIdentitySince(ctx, gen.CountInsuranceExtractionsForIdentitySinceParams{IdentityID: identityID, Since: day})
	if err != nil {
		return LimitNone, err
	}
	personMonth, err := q.CountInsuranceExtractionsForIdentitySince(ctx, gen.CountInsuranceExtractionsForIdentitySinceParams{IdentityID: identityID, Since: month})
	if err != nil {
		return LimitNone, err
	}
	deployment, err := q.CountInsuranceExtractionsSince(ctx, day)
	if err != nil {
		return LimitNone, err
	}
	return s.Limits.Exceeded(personDay, personMonth, deployment), nil
}

// record writes the row for a call that reached the model (or failed before it on the trim).
// The row is the limit and the spend record; a failure to write it is logged, not returned.
func (s *Service) record(ctx context.Context, identityID, docID uuid.UUID, status string, u Usage, elapsed time.Duration, cause error) {
	errText := ""
	if cause != nil {
		errText = cut(cause.Error(), 200)
		slog.Warn("insurance: certificate read failed", "identity", identityID, "document", docID, "error", cause)
	}
	_, err := s.store.Queries().InsertInsuranceExtraction(ctx, gen.InsertInsuranceExtractionParams{
		IdentityID: identityID, DocumentID: pgtype.UUID{Bytes: docID, Valid: true}, Model: s.Model, Status: status,
		InputTokens: int32(u.InputTokens), OutputTokens: int32(u.OutputTokens), DurationMs: int32(elapsed.Milliseconds()), Error: errText,
	})
	if err != nil {
		slog.Error("insurance: could not record the extraction", "error", err)
	}
}

func cleanContentType(ct string) string {
	ct = strings.TrimSpace(strings.ToLower(ct))
	if i := strings.IndexByte(ct, ';'); i >= 0 {
		ct = strings.TrimSpace(ct[:i])
	}
	return ct
}
```
If the generated `Since` param is `time.Time` rather than `pgtype.Timestamptz`, pass the time.

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./internal/insurance/ -timeout 300s`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/insurance
git commit -m "feat(insurance): the extraction service stores, limits, reads and records

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 10: The route, the wiring, the feed kind

**Files:**
- Create: `backend/internal/api/insurance_extract_handler.go`
- Modify: `backend/internal/api/server.go`, `backend/internal/api/router.go`, `backend/internal/api/auth_handlers.go`, `backend/internal/feed/kinds.go`, `backend/cmd/server/main.go`, `backend/internal/api/map_e2e_test.go`

- [ ] **Step 1: The server field**

In `backend/internal/api/server.go` add to `Server`:
```go
	extraction *insurance.Service // set by SetInsuranceExtraction; nil = certificate reading is off
```
and the setter:
```go
// SetInsuranceExtraction turns on certificate reading (POST /insurance-policies/extract) and
// Me.features.insuranceExtraction. Nil keeps it off: the route answers 503.
func (s *Server) SetInsuranceExtraction(svc *insurance.Service) { s.extraction = svc }
```
Import `github.com/arelenglish/harbor_master/backend/internal/insurance`. In `auth_handlers.go`, `GetMe` passes `s.extraction != nil` to `meFrom` (and any other `meFrom` caller passes the same).

- [ ] **Step 2: The feed kind**

In `backend/internal/feed/kinds.go`, after `"insurance.removed"`:
```go
	"insurance.certificate_read": minor(CategoryVessels), // a certificate was uploaded and read
```

- [ ] **Step 3: The handler**

`backend/internal/api/insurance_extract_handler.go`:
```go
package api

import (
	"errors"
	"io"
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5/middleware"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/insurance"
)

// handleInsuranceExtract (RequireTenant + RequireAuth) reads a multipart `file` (a PDF or a
// photo of a certificate of insurance), stores it as the caller's document, reads the policy
// details with the certificate reader, and answers the draft (InsuranceExtraction). Nothing is
// saved: the person confirms with the policy routes. Hand-mounted (multipart), like /documents.
// Refusals are ErrorResponse with the field (convention #9): 503 off, 415 type, 413 size,
// 429 a limit. A read that fails is a 200 with readable=false.
func (s *Server) handleInsuranceExtract(w http.ResponseWriter, r *http.Request) {
	if s.extraction == nil {
		writeAPIErrorField(w, http.StatusServiceUnavailable, "Certificate reading is not set up on this site. Type the details.", "file")
		return
	}
	id, ok := auth.IdentityFrom(r.Context())
	if !ok {
		writeAPIError(w, http.StatusUnauthorized, "Sign in first.")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, insurance.MaxUploadBytes+(1<<20))
	mr, err := r.MultipartReader()
	if err != nil {
		writeAPIErrorField(w, http.StatusBadRequest, "Send the certificate as a file.", "file")
		return
	}
	var filename, contentType string
	var buf []byte
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			if tooLarge(err) {
				writeAPIErrorField(w, http.StatusRequestEntityTooLarge, "The file is too large (10 MB at most).", "file")
				return
			}
			writeAPIErrorField(w, http.StatusBadRequest, "Send the certificate as a file.", "file")
			return
		}
		if part.FormName() != "file" {
			part.Close()
			continue
		}
		filename = part.FileName()
		contentType = part.Header.Get("Content-Type")
		b, e := io.ReadAll(io.LimitReader(part, insurance.MaxUploadBytes+1))
		part.Close()
		if e != nil {
			writeAPIErrorField(w, http.StatusBadRequest, "The file could not be read.", "file")
			return
		}
		buf = b
	}
	if len(buf) == 0 {
		writeAPIErrorField(w, http.StatusBadRequest, "Choose a file.", "file")
		return
	}
	res, err := s.extraction.Extract(r.Context(), id.IdentityID, insurance.Upload{Filename: filename, ContentType: contentType, Bytes: buf})
	var le *insurance.LimitError
	switch {
	case errors.Is(err, insurance.ErrUnsupported):
		writeAPIErrorField(w, http.StatusUnsupportedMediaType, "Use a PDF, JPEG or PNG.", "file")
		return
	case errors.Is(err, insurance.ErrTooLarge):
		writeAPIErrorField(w, http.StatusRequestEntityTooLarge, "The file is too large (10 MB at most).", "file")
		return
	case errors.As(err, &le):
		writeAPIErrorField(w, http.StatusTooManyRequests, le.Error(), "file")
		return
	case err != nil:
		slog.Error("insurance: extract failed", "req", middleware.GetReqID(r.Context()), "error", err)
		writeAPIError(w, http.StatusInternalServerError, "Something went wrong. Please try again.")
		return
	}
	s.recordPersonal(r.Context(), "insurance.certificate_read", nil, "", "uploaded an insurance certificate",
		map[string]any{"documentId": res.DocumentID, "readable": res.Draft.Readable})
	writeJSON(w, http.StatusOK, extractionToAPI(res))
}

func extractionToAPI(res insurance.Result) InsuranceExtraction {
	f := res.Draft.Fields
	notes := res.Draft.Notes
	if notes == nil {
		notes = []string{}
	}
	return InsuranceExtraction{
		DocumentId: res.DocumentID,
		Readable:   res.Draft.Readable,
		Notes:      notes,
		Fields: InsuranceExtractionFields{
			InsuredName: f.InsuredName, Provider: f.Provider, PolicyNumber: f.PolicyNumber,
			EffectiveDate: f.EffectiveDate, ExpiryDate: f.ExpiryDate,
			LiabilityLimitCents: f.LiabilityLimitCents,
			VesselName: f.VesselName, HullId: f.HullID,
			AgentName: f.AgentName, AgentPhone: f.AgentPhone, AgentEmail: f.AgentEmail,
		},
	}
}
```
Match the generated field names (`HullId`, `DocumentId`) and types; if `writeAPIErrorField`/`writeJSON` take a different order of args, follow `router.go`.

- [ ] **Step 4: Mount the route**

In `backend/internal/api/router.go`, in the `RequireTenant`+`RequireAuth` group next to the insurance policy routes (line ~182), add:
```go
			// Reads a certificate of insurance into the policy form (multipart: hand-mounted).
			r.Post("/insurance-policies/extract", server.handleInsuranceExtract)
```
It must sit in the group whose middleware is `tenancy.RequireTenant` AND `auth.RequireAuth` (the same group as `/insurance-policies` POST); check the group's middleware stack before placing it. Chi matches the literal `/insurance-policies/extract` before `/insurance-policies/{id}`, so the PUT/DELETE `{id}` routes are unaffected.

- [ ] **Step 5: Wire it in `main.go`**

In `backend/cmd/server/main.go`, after `server.SetPeoplePhotos(...)`:
```go
	// Certificate reading is on only with a Claude credential in the environment (the SDK
	// reads it itself). Off, the route answers 503 and the web hides the picker.
	if config.ClaudeConfigured() {
		docsvc := documents.NewService(store, blob)
		extraction := insurance.NewService(store, docsvc, insurance.NewClaudeReader(cfg.AnthropicModel, "", ""), cfg.AnthropicModel)
		extraction.Limits.PerDeploymentPerDay = cfg.InsuranceExtractionDailyCap
		server.SetInsuranceExtraction(extraction)
		slog.Info("insurance: certificate reading on", "model", cfg.AnthropicModel, "dailyCap", cfg.InsuranceExtractionDailyCap)
	} else {
		slog.Info("insurance: certificate reading off (no Claude credential)")
	}
```
Reuse the `documents.NewService(store, blob)` value already passed to `NewServer` if it is a named variable; otherwise the extra construction is fine (the service is stateless).

- [ ] **Step 6: The e2e env gets a fake reader**

In `backend/internal/api/map_e2e_test.go`: add `certReader *insurance.FakeReader` and `extraction *insurance.Service` to `mapEnv`; in `setupMapAPI`, after `srv.SetPeoplePhotos(...)`:
```go
	certReader := &insurance.FakeReader{Answer: insurance.RawAnswer{IsProofOfInsurance: true}}
	extraction := insurance.NewService(store, documents.NewService(store, blob), certReader, "claude-test")
	srv.SetInsuranceExtraction(extraction)
```
and set `certReader: certReader, extraction: extraction` on the returned env.

- [ ] **Step 7: Build and run the existing feed coverage test to see it fail on the new kind**

Run: `cd backend && go build ./... && go test ./internal/api/ -run TestActivityFeedE2E -timeout 900s`
Expected: builds; FAIL: "catalog kinds that no activity e2e test writes: [insurance.certificate_read]".

- [ ] **Step 8: The coverage step**

In `backend/internal/api/activity_feed_e2e_test.go`, right after the `has("insurance.added", …)` step (line ~462), add:
```go
	if r := uploadTo(res, "/api/v1/insurance-policies/extract", "application/pdf", "coi.pdf", []byte("%PDF-1.4 fake"), nil); r.StatusCode != 200 {
		t.Fatalf("extract: %d", r.StatusCode)
	}
	has("insurance.certificate_read", "minor", "resident", "uploaded an insurance certificate")
```
and generalize the multipart helper in `documents_e2e_test.go`: rename the body of `uploadDoc` into `uploadTo(c *client, path, contentType, filename string, data []byte, fields map[string]string) *http.Response` and make `uploadDoc` call `uploadTo(c, "/api/v1/documents", …)`. The fake reader answers for any bytes; `PrepareForModel` fails on the fake PDF bytes, which is fine: the feed row is written for an unreadable draft too (`readable: false`).

- [ ] **Step 9: Run the feed test and `go vet`**

Run: `cd backend && go vet ./... && go test ./internal/api/ -run TestActivityFeedE2E -timeout 900s`
Expected: PASS.

- [ ] **Step 10: Commit**

```bash
git add backend
git commit -m "feat(api): POST /insurance-policies/extract reads a certificate into a draft

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 11: The e2e test

**Files:**
- Create: `backend/internal/api/insurance_extract_e2e_test.go`

- [ ] **Step 1: Write the test**

```go
package api_test

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/insurance"
)

// readerAnswer is what the fake "reads" from any file.
func readerAnswer() insurance.RawAnswer {
	s := func(v string) *string { return &v }
	f := 500000.0
	return insurance.RawAnswer{
		IsProofOfInsurance: true, InsuredName: s("Jane Mariner"), Provider: s("Harbor Mutual Insurance Company"),
		PolicyNumber: s("POL0000001"), EffectiveDate: s("2025-06-21"), ExpiryDate: s("2099-06-21"),
		LiabilityLimitDollars: &f, HullID: s("ABC12345D404"), AgentName: s("Bay State Agency"), AgentPhone: s("555-010-2883"),
	}
}

type extraction struct {
	DocumentId string            `json:"documentId"`
	Readable   bool              `json:"readable"`
	Fields     map[string]any    `json:"fields"`
	Notes      []string          `json:"notes"`
}

// TestInsuranceExtractE2E: the whole walk-through with the fake reader. No test calls the network.
func TestInsuranceExtractE2E(t *testing.T) {
	e := setupMapAPI(t)
	const ptown = "provincetown.localhost"
	ctx := context.Background()
	pdf := []byte("%PDF-1.4 fake certificate")

	boater := e.client(t, ptown)
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "boater@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}

	// Me says the feature is on.
	var me struct {
		Features struct{ InsuranceExtraction bool } `json:"features"`
	}
	decode(t, boater.get("/api/v1/auth/me"), &me)
	if !me.Features.InsuranceExtraction {
		t.Fatal("Me.features.insuranceExtraction must be true in the e2e env")
	}

	// 415 and 413 before anything is stored.
	if r := uploadTo(boater, "/api/v1/insurance-policies/extract", "image/heic", "a.heic", []byte{1}, nil); r.StatusCode != 415 {
		t.Fatalf("heic: want 415, got %d", r.StatusCode)
	}
	if r := uploadTo(boater, "/api/v1/insurance-policies/extract", "application/pdf", "big.pdf", make([]byte, insurance.MaxUploadBytes+1), nil); r.StatusCode != 413 {
		t.Fatalf("too large: want 413, got %d", r.StatusCode)
	}
	var n int
	_ = e.superPool.QueryRow(ctx, `SELECT count(*) FROM documents`).Scan(&n)
	if n != 0 {
		t.Fatalf("a refused upload stores nothing: %d documents", n)
	}

	// A read: the fake PDF fails the trim → readable=false, the document is kept, the row says failed.
	e.certReader.Answer = readerAnswer()
	var ex extraction
	r := uploadTo(boater, "/api/v1/insurance-policies/extract", "application/pdf", "coi.pdf", pdf, nil)
	if r.StatusCode != 200 {
		t.Fatalf("extract: want 200, got %d", r.StatusCode)
	}
	decode(t, r, &ex)
	if ex.Readable || ex.DocumentId == "" {
		t.Fatalf("a broken PDF is an unreadable draft with the document kept: %+v", ex)
	}
	var status string
	_ = e.superPool.QueryRow(ctx, `SELECT status FROM insurance_extractions ORDER BY created_at DESC LIMIT 1`).Scan(&status)
	if status != "failed" {
		t.Fatalf("row: %s", status)
	}

	// A JPEG goes to the reader as is: a full draft.
	r = uploadTo(boater, "/api/v1/insurance-policies/extract", "image/jpeg", "card.jpg", []byte{0xff, 0xd8, 1, 2}, nil)
	if r.StatusCode != 200 {
		t.Fatalf("extract jpeg: %d", r.StatusCode)
	}
	decode(t, r, &ex)
	if !ex.Readable || ex.Fields["policyNumber"] != "POL0000001" || ex.Fields["liabilityLimitCents"] != float64(50000000) || ex.Fields["vesselName"] != nil {
		t.Fatalf("draft: %+v", ex)
	}
	docID := ex.DocumentId
	_ = e.superPool.QueryRow(ctx, `SELECT status FROM insurance_extractions ORDER BY created_at DESC LIMIT 1`).Scan(&status)
	if status != "ok" {
		t.Fatalf("row: %s", status)
	}

	// The reader fails → 200, readable=false, row failed.
	e.certReader.Err = errors.New("timeout")
	r = uploadTo(boater, "/api/v1/insurance-policies/extract", "image/png", "card.png", []byte{1}, nil)
	decode(t, r, &ex)
	if r.StatusCode != 200 || ex.Readable || len(ex.Notes) != 1 || !strings.Contains(ex.Notes[0], "could not read") {
		t.Fatalf("failed read: %d %+v", r.StatusCode, ex)
	}
	e.certReader.Err = nil

	// Save the policy with the draft + the certificate. Then another person's document → 400.
	var policy struct {
		Id         string  `json:"id"`
		DocumentId *string `json:"documentId"`
		HullId     *string `json:"hullId"`
	}
	body := obj("insuredName", "Jane Mariner", "provider", "Harbor Mutual Insurance Company", "policyNumber", "POL0000001",
		"effectiveDate", "2025-06-21", "expiryDate", "2099-06-21", "liabilityLimitCents", 50000000,
		"hullId", "ABC12345D404", "agentName", "Bay State Agency", "agentPhone", "555-010-2883", "documentId", docID)
	r = boater.post("/api/v1/insurance-policies", body)
	if r.StatusCode != 200 {
		t.Fatalf("create policy: %d", r.StatusCode)
	}
	decode(t, r, &policy)
	if policy.DocumentId == nil || *policy.DocumentId != docID || policy.HullId == nil || *policy.HullId != "ABC12345D404" {
		t.Fatalf("policy: %+v", policy)
	}
	other := e.client(t, ptown)
	other.ensureCSRF()
	if r := other.post("/api/v1/auth/register", obj("email", "other@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register other: %d", r.StatusCode)
	}
	r = other.post("/api/v1/insurance-policies", obj("insuredName", "Other", "documentId", docID))
	var refusal struct {
		Message string  `json:"message"`
		Field   *string `json:"field"`
	}
	decode(t, r, &refusal)
	if r.StatusCode != 400 || refusal.Field == nil || *refusal.Field != "documentId" {
		t.Fatalf("another person's document: %d %+v", r.StatusCode, refusal)
	}

	// The owner opens the certificate; the harbormaster cannot until the vessel is used here.
	if r := boater.get("/api/v1/documents/" + docID); r.StatusCode != 200 {
		t.Fatalf("owner opens: %d", r.StatusCode)
	}
	admin := e.client(t, ptown)
	admin.ensureCSRF()
	if r := admin.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("admin login: %d", r.StatusCode)
	}
	if r := admin.get("/api/v1/admin/documents/" + docID); r.StatusCode != 404 {
		t.Fatalf("no usage yet: want 404, got %d", r.StatusCode)
	}
	// Link the policy to a vessel and apply with it (the mooring apply helper the other e2e
	// tests use: see vessels_e2e_test.go for the vessel create + apply calls; reuse them).
	vesselID := createVesselWithPolicy(t, boater, policy.Id)
	applyWithVessel(t, e, boater, vesselID)
	if r := admin.get("/api/v1/admin/documents/" + docID); r.StatusCode != 200 {
		t.Fatalf("usage-link: want 200, got %d", r.StatusCode)
	}
	// The admin reads the policy with its new fields.
	var policies []struct {
		DocumentId *string `json:"documentId"`
	}
	var memberID string
	_ = e.superPool.QueryRow(ctx, `SELECT u.id::text FROM users u JOIN identities i ON i.id=u.identity_id WHERE i.email='boater@x.test'`).Scan(&memberID)
	decode(t, admin.get("/api/v1/admin/users/"+memberID+"/insurance"), &policies)
	if len(policies) != 1 || policies[0].DocumentId == nil {
		t.Fatalf("admin policy read: %+v", policies)
	}

	// Limits: 5 a day, then 429 with the sentence; the row count does not move.
	e.extraction.Limits = insurance.Limits{PerPersonPerDay: 5, PerPersonPer30Days: 100, PerDeploymentPerDay: 0}
	var before int
	_ = e.superPool.QueryRow(ctx, `SELECT count(*) FROM insurance_extractions`).Scan(&before)
	for i := before; i < 5; i++ {
		if r := uploadTo(boater, "/api/v1/insurance-policies/extract", "image/jpeg", "c.jpg", []byte{1}, nil); r.StatusCode != 200 {
			t.Fatalf("read %d: %d", i, r.StatusCode)
		}
	}
	r = uploadTo(boater, "/api/v1/insurance-policies/extract", "image/jpeg", "c.jpg", []byte{1}, nil)
	decode(t, r, &refusal)
	if r.StatusCode != 429 || !strings.Contains(refusal.Message, "today's limit") {
		t.Fatalf("sixth: %d %+v", r.StatusCode, refusal)
	}
	var after int
	_ = e.superPool.QueryRow(ctx, `SELECT count(*) FROM insurance_extractions`).Scan(&after)
	if after != 5 {
		t.Fatalf("a refused request writes no row: %d", after)
	}
	// The deployment cap counts everyone: the other person is refused too.
	e.extraction.Limits = insurance.Limits{PerPersonPerDay: 0, PerPersonPer30Days: 0, PerDeploymentPerDay: 5}
	r = uploadTo(other, "/api/v1/insurance-policies/extract", "image/jpeg", "c.jpg", []byte{1}, nil)
	decode(t, r, &refusal)
	if r.StatusCode != 429 || !strings.Contains(refusal.Message, "busy today") {
		t.Fatalf("deployment cap: %d %+v", r.StatusCode, refusal)
	}
	e.extraction.Limits = insurance.DefaultLimits

	// Anonymous → 401.
	anon := e.client(t, ptown)
	anon.ensureCSRF()
	if r := uploadTo(anon, "/api/v1/insurance-policies/extract", "image/jpeg", "c.jpg", []byte{1}, nil); r.StatusCode != 401 {
		t.Fatalf("anon: %d", r.StatusCode)
	}
	_ = http.StatusOK
}

// TestInsuranceExtractOff: with no reader the route answers 503 and Me says so.
func TestInsuranceExtractOff(t *testing.T) {
	e := setupMapAPI(t)
	e.extraction = nil
	// The server keeps the service it was given; build the off state through the setter.
	e.srv.SetInsuranceExtraction(nil)
	boater := e.client(t, "provincetown.localhost")
	boater.ensureCSRF()
	if r := boater.post("/api/v1/auth/register", obj("email", "off@x.test", "password", "supersecret12")); r.StatusCode != 200 && r.StatusCode != 201 {
		t.Fatalf("register: %d", r.StatusCode)
	}
	if r := uploadTo(boater, "/api/v1/insurance-policies/extract", "image/jpeg", "c.jpg", []byte{1}, nil); r.StatusCode != 503 {
		t.Fatalf("off: want 503, got %d", r.StatusCode)
	}
	var me struct {
		Features struct{ InsuranceExtraction bool } `json:"features"`
	}
	decode(t, boater.get("/api/v1/auth/me"), &me)
	if me.Features.InsuranceExtraction {
		t.Fatal("Me must say the feature is off")
	}
}
```
`TestInsuranceExtractOff` needs `srv` on `mapEnv` (add `srv *api.Server` to the struct and set it in `setupMapAPI`). `createVesselWithPolicy` and `applyWithVessel` are small helpers to write in this file from the calls `vessels_e2e_test.go` (create a vessel) and `admin_application_detail_e2e_test.go` (~line 100, an application with `vesselId`) already make (create a vessel with `insurancePolicyId`, then a mooring application with `vesselId` inside the test harbor's mooring field — copy the geometry the map e2e uses; the exact spot does not matter, only that `permit_applications.vessel_id` is set). The test may also set `permit_applications.vessel_id` directly with SQL through `e.superPool` after a plain apply, which is simpler and still exercises the usage-link query.

- [ ] **Step 2: Run it**

Run: `cd backend && go test ./internal/api/ -run 'TestInsuranceExtract' -timeout 900s -v`
Expected: PASS (fix the names the generated code or the helpers use until it does; do not weaken an assertion).

- [ ] **Step 3: Run the whole backend gate**

Run: `cd backend && go test ./... -timeout 1500s`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add backend
git commit -m "test(api): the certificate reading walk-through

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 12: The live fixture test

**Files:**
- Create: `backend/internal/insurance/live_test.go`

- [ ] **Step 1: Write it** (skips unless `HARBOR_CLAUDE_LIVE_TEST=1` and the fixtures exist; the one test that spends money)

```go
package insurance

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/config"
)

// TestLiveFixtures reads the real certificates in docs/superpowers/specs/fixtures/coi (ignored
// by git) with the real model. It runs only with HARBOR_CLAUDE_LIVE_TEST=1 and a credential:
// it spends a few cents per file, so it is for a developer's machine, never CI.
func TestLiveFixtures(t *testing.T) {
	if os.Getenv("HARBOR_CLAUDE_LIVE_TEST") != "1" {
		t.Skip("set HARBOR_CLAUDE_LIVE_TEST=1 to read the fixtures with the real model")
	}
	if !config.ClaudeConfigured() {
		t.Skip("no Claude credential in the environment")
	}
	dir := filepath.Join("..", "..", "..", "docs", "superpowers", "specs", "fixtures", "coi")
	cases := []struct {
		file                      string
		policy, hull, expiry      string
		liabilityCents            int64
	}{
		{"<certificate>.pdf", "POL0000001", "ABC12345D404", "2026-06-21", 50000000},
		{"<earlier-certificate>.pdf", "POL0000001", "ABC12345D404", "2025-06-10", 50000000},
		{"<id-card>.pdf", "POL0000001", "", "2026-06-21", 0},
	}
	reader := NewClaudeReader(config.Load().AnthropicModel, "", "")
	for _, c := range cases {
		t.Run(c.file, func(t *testing.T) {
			data, err := os.ReadFile(filepath.Join(dir, c.file))
			if err != nil {
				t.Skipf("fixture missing: %v", err)
			}
			bytes, _, err := PrepareForModel(context.Background(), data, "application/pdf")
			if err != nil {
				t.Fatal(err)
			}
			raw, usage, err := reader.Read(context.Background(), Input{Bytes: bytes, ContentType: "application/pdf"})
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("tokens in=%d out=%d", usage.InputTokens, usage.OutputTokens)
			d := Normalize(raw, time.Now())
			if !d.Readable || d.Fields.PolicyNumber == nil || *d.Fields.PolicyNumber != c.policy {
				t.Fatalf("policy number: %+v", d)
			}
			if d.Fields.ExpiryDate == nil || *d.Fields.ExpiryDate != c.expiry {
				t.Fatalf("expiry: %+v", d.Fields.ExpiryDate)
			}
			if c.hull != "" && (d.Fields.HullID == nil || *d.Fields.HullID != c.hull) {
				t.Fatalf("hull: %+v", d.Fields.HullID)
			}
			if c.liabilityCents > 0 && (d.Fields.LiabilityLimitCents == nil || *d.Fields.LiabilityLimitCents != c.liabilityCents) {
				t.Fatalf("liability: %+v", d.Fields.LiabilityLimitCents)
			}
		})
	}
}
```

- [ ] **Step 2: Run it once for real** (the developer, with a credential; reports the token counts for CLAUDE.md)

Run: `cd backend && HARBOR_CLAUDE_LIVE_TEST=1 go test ./internal/insurance/ -run TestLiveFixtures -v`
Expected: PASS, three sub-tests, each logging `tokens in=… out=…`. Record the numbers in the CLAUDE.md section (Task 15). If a value is read differently (for example the ID card has no liability line), adjust the expectation to the truth of the document, never the prompt to the test. If a field is wrong on a certificate, improve the rule in `systemPrompt` and run again.

- [ ] **Step 3: Confirm the fixtures are ignored, then commit**

Run: `git status --short docs/superpowers/specs/fixtures/` → prints nothing.
```bash
git add backend/internal/insurance/live_test.go
git commit -m "test(insurance): the live fixture test, env-gated

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 13: Web — the certificate picker in the policy form

**Files:**
- Create: `web/src/lib/postForm.ts`, `web/src/account/certificate.ts`, `web/src/account/CertificatePicker.tsx`, `web/src/account/PolicyForm.test.tsx`
- Modify: `web/src/vessels/uploadPhoto.ts`, `web/src/account/PolicyForm.tsx`

- [ ] **Step 1: Move `postForm` to `lib`** (convention #15)

`web/src/lib/postForm.ts`:
```ts
import { csrfToken_, signalUnauthorized } from "../auth/csrf";

export type PostFormResult = { ok: true; body: unknown; status: number } | { ok: false; message: string; status: number };

/**
 * postForm POSTs a multipart form to one of the hand-mounted routes (the openapi-fetch client
 * cannot model multipart). A refusal returns the server's message (convention #9).
 */
export async function postForm(path: string, fd: FormData): Promise<PostFormResult> {
  const res = await fetch(`${window.location.origin}${path}`, {
    method: "POST",
    body: fd,
    credentials: "include",
    headers: { "X-CSRF-Token": await csrfToken_() },
  });
  if (res.status === 401) signalUnauthorized(path);
  if (!res.ok) {
    let message = "The upload failed. Try again.";
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // a plain-text body keeps the generic line
    }
    return { ok: false, message, status: res.status };
  }
  return { ok: true, body: await res.json(), status: res.status };
}
```
In `web/src/vessels/uploadPhoto.ts`, delete the local `postForm` and import it: `import { postForm } from "../lib/postForm";` (the two callers only read `ok`, `body`, `message`, so the added `status` changes nothing).

- [ ] **Step 2: The upload call**

`web/src/account/certificate.ts`:
```ts
import type { components } from "@harbor/core";
import { postForm } from "../lib/postForm";

export type InsuranceExtraction = components["schemas"]["InsuranceExtraction"];
export type ReadResult = { ok: true; result: InsuranceExtraction } | { ok: false; message: string };

// The file kinds the reader takes. HEIC is not among them on purpose: with this accept list
// Safari on an iPhone converts a HEIC photo to JPEG.
export const CERTIFICATE_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

/** readCertificate sends the file to POST /insurance-policies/extract and returns the draft. */
export async function readCertificate(file: File): Promise<ReadResult> {
  const fd = new FormData();
  fd.append("file", file);
  const r = await postForm("/api/v1/insurance-policies/extract", fd);
  return r.ok ? { ok: true, result: r.body as InsuranceExtraction } : { ok: false, message: r.message };
}
```

- [ ] **Step 3: The picker block**

`web/src/account/CertificatePicker.tsx`:
```tsx
import { useRef, useState } from "react";
import { Button } from "../ui/Button";
import { CERTIFICATE_ACCEPT, readCertificate, type InsuranceExtraction } from "./certificate";

/**
 * CertificatePicker is the "Fill from your insurance certificate" block at the top of the
 * policy form. It uploads the file, then hands the draft to the form. It shows the server's
 * refusal (a limit, a bad type) under the button. Nothing is saved here.
 */
export function CertificatePicker({
  onDraft,
  attached,
  onDetach,
}: {
  onDraft: (file: File, draft: InsuranceExtraction) => void;
  /** The certificate on the policy right now, when there is one. */
  attached?: { name: string; url?: string } | null;
  onDetach?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function pick(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    setMessage("");
    const r = await readCertificate(file);
    setBusy(false);
    if (!r.ok) {
      setMessage(r.message);
      return;
    }
    onDraft(file, r.result);
  }

  return (
    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept={CERTIFICATE_ACCEPT}
          className="sr-only"
          aria-label="Choose your insurance certificate"
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button type="button" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Reading…" : attached ? "Replace certificate" : "Fill from your insurance certificate"}
        </Button>
        <span className="text-xs text-slate-500">A PDF, or a photo of the card. We read it and fill the form; you check and save.</span>
      </div>
      {attached && (
        <div className="mt-2 flex items-center gap-2 text-sm text-slate-700">
          <span>Certificate:</span>
          {attached.url ? (
            <a className="underline" href={attached.url} target="_blank" rel="noreferrer">
              {attached.name}
            </a>
          ) : (
            <span>{attached.name}</span>
          )}
          {onDetach && (
            <button type="button" className="text-slate-500 hover:text-slate-800" aria-label="Remove the certificate from this policy" onClick={onDetach}>
              ✕
            </button>
          )}
        </div>
      )}
      {message && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {message}
        </p>
      )}
    </div>
  );
}
```

- [ ] **Step 4: The failing form tests**

`web/src/account/PolicyForm.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { PolicyForm } from "./PolicyForm";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

const meWithReading = http.get("*/api/v1/auth/me", () =>
  HttpResponse.json({ ...defaultMe, features: { insuranceExtraction: true } }),
);

const draft = {
  documentId: "d1",
  readable: true,
  fields: {
    insuredName: "Jane Mariner",
    provider: "Harbor Mutual Insurance Company",
    policyNumber: "POL0000001",
    effectiveDate: "2025-06-21",
    expiryDate: "2026-06-21",
    liabilityLimitCents: 50000000,
    vesselName: null,
    hullId: "ABC12345D404",
    agentName: "Bay State Agency",
    agentPhone: "555-010-2883",
    agentEmail: null,
  },
  notes: ["The certificate lists two insured names."],
};

function mount(extra: Parameters<typeof server.use> = []) {
  server.use(...extra);
  return renderWithProviders(<PolicyForm brand="#0ea5e9" onSaved={() => {}} />, { route: "/account/insurance" });
}

describe("PolicyForm", () => {
  it("hides the certificate picker when the deployment cannot read certificates", async () => {
    mount();
    await screen.findByPlaceholderText(/jane mariner/i);
    expect(screen.queryByRole("button", { name: /fill from your insurance certificate/i })).not.toBeInTheDocument();
  });

  it("reads a certificate, fills and tags the inputs, shows the notes, and saves the draft with the document", async () => {
    let posted: Record<string, unknown> | null = null;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.json(draft)),
      http.post("*/api/v1/insurance-policies", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "p1", insuredName: "Jane Mariner", documentId: "d1" });
      }),
    ]);
    const file = new File(["%PDF-1.4"], "coi.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), file);

    expect(await screen.findByDisplayValue("POL0000001")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Jane Mariner")).toBeInTheDocument();
    expect(screen.getByDisplayValue("500000")).toBeInTheDocument(); // dollars
    expect(screen.getByDisplayValue("ABC12345D404")).toBeInTheDocument();
    expect(screen.getByText("The certificate lists two insured names.")).toBeInTheDocument();
    expect(screen.getByText("coi.pdf")).toBeInTheDocument();
    // Nine inputs were filled: name, provider, number, effective, expiry, liability, hull, agent name, agent phone.
    expect(screen.getAllByText(/from your certificate/i).length).toBe(9);

    // Editing a filled input drops its tag.
    const number = screen.getByDisplayValue("POL0000001");
    await user.clear(number);
    await user.type(number, "BUS1");
    expect(screen.getAllByText(/from your certificate/i).length).toBe(8);

    await user.click(screen.getByRole("button", { name: /save policy/i }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({
      insuredName: "Jane Mariner",
      policyNumber: "BUS1",
      liabilityLimitCents: 50000000,
      hullId: "ABC12345D404",
      documentId: "d1",
    });
  });

  it("shows the message of an unreadable certificate and keeps the file attached", async () => {
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () =>
        HttpResponse.json({ ...draft, readable: false, fields: {}, notes: ["We could not read this certificate. Type the details."] }),
      ),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "blur.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText(/we could not read this certificate/i)).toBeInTheDocument();
    expect(screen.getByText("blur.jpg")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/jane mariner/i)).toHaveValue("");
  });

  it("shows the server's refusal under the picker (a limit)", async () => {
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () =>
        HttpResponse.json({ message: "You have reached today's limit for reading certificates. Type the details, or try again tomorrow.", field: "file" }, { status: 429 }),
      ),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "c.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/today's limit/i);
  });

  it("✕ detaches the certificate and the saved body carries no documentId", async () => {
    let posted: Record<string, unknown> | null = null;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.json(draft)),
      http.post("*/api/v1/insurance-policies", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "p1", insuredName: "Jane Mariner" });
      }),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "coi.pdf", { type: "application/pdf" }));
    await screen.findByDisplayValue("POL0000001");
    await user.click(screen.getByRole("button", { name: /remove the certificate from this policy/i }));
    expect(screen.queryByText("coi.pdf")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /save policy/i }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect((posted as Record<string, unknown>).documentId).toBeNull();
  });

  it("never nests a form", async () => {
    mount([meWithReading]);
    await screen.findByPlaceholderText(/jane mariner/i);
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });
});
```
(Each filled input has ONE tag; the draft fills nine inputs, so 9 before the edit and 8 after. If the DOM disagrees, the form is wrong, not the test.)

- [ ] **Step 5: Run them to see them fail**

Run: `pnpm --filter web test -- account/PolicyForm`
Expected: FAIL (no picker, no new inputs).

- [ ] **Step 6: The form**

Edit `web/src/account/PolicyForm.tsx`:

Imports to add:
```tsx
import { useAuth } from "../auth/AuthProvider";
import { centsToDollars, dollarsToCents } from "../lib/format";
import { CertificatePicker } from "./CertificatePicker";
import type { InsuranceExtraction } from "./certificate";
```
State to add after `expiryDate`:
```tsx
  const [liabilityDollars, setLiabilityDollars] = useState(
    editing?.liabilityLimitCents != null ? centsToDollars(editing.liabilityLimitCents) : "",
  );
  const [vesselName, setVesselName] = useState(editing?.vesselName ?? "");
  const [hullId, setHullId] = useState(editing?.hullId ?? "");
  const [agentName, setAgentName] = useState(editing?.agentName ?? "");
  const [agentPhone, setAgentPhone] = useState(editing?.agentPhone ?? "");
  const [agentEmail, setAgentEmail] = useState(editing?.agentEmail ?? "");
  // The certificate on the policy: the stored one, or the one just read.
  const [documentId, setDocumentId] = useState<string | null>(editing?.documentId ?? null);
  const [documentName, setDocumentName] = useState(editing?.documentId ? "Open" : "");
  // Which inputs the certificate filled; an edit drops the tag.
  const [fromCert, setFromCert] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<string[]>([]);
  const { me } = useAuth();
  const canRead = !!me?.features?.insuranceExtraction;
```
A helper inside the component:
```tsx
  // applyDraft fills every non-null field (a typed value is replaced: they asked for the fill).
  function applyDraft(file: File, d: InsuranceExtraction) {
    setDocumentId(d.documentId);
    setDocumentName(file.name);
    setNotes(d.notes);
    if (!d.readable) {
      setFromCert(new Set());
      return;
    }
    const f = d.fields;
    const filled = new Set<string>();
    const set = (key: string, v: string | null | undefined, setter: (s: string) => void) => {
      if (v == null) return;
      setter(v);
      filled.add(key);
    };
    set("insuredName", f.insuredName, setInsuredName);
    set("provider", f.provider, setProvider);
    set("policyNumber", f.policyNumber, setPolicyNumber);
    set("effectiveDate", f.effectiveDate, setEffectiveDate);
    set("expiryDate", f.expiryDate, setExpiryDate);
    set("liabilityLimit", f.liabilityLimitCents != null ? centsToDollars(f.liabilityLimitCents) : null, setLiabilityDollars);
    set("vesselName", f.vesselName, setVesselName);
    set("hullId", f.hullId, setHullId);
    set("agentName", f.agentName, setAgentName);
    set("agentPhone", f.agentPhone, setAgentPhone);
    set("agentEmail", f.agentEmail, setAgentEmail);
    setFromCert(filled);
    fe.clearAll();
  }
  const untag = (key: string) =>
    setFromCert((s) => {
      if (!s.has(key)) return s;
      const n = new Set(s);
      n.delete(key);
      return n;
    });
  const Tag = ({ k }: { k: string }) =>
    fromCert.has(k) ? <span className="ml-2 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-700">From your certificate</span> : null;
```
In `submit`, add a validation line after the date check:
```tsx
    if (liabilityDollars.trim() !== "" && (Number.isNaN(Number(liabilityDollars)) || Number(liabilityDollars) < 0))
      errs.liabilityLimit = "Enter the liability limit in dollars.";
```
and extend the body:
```tsx
    const body: InsurancePolicyInput = {
      insuredName: insuredName.trim(),
      provider: provider.trim(),
      policyNumber: policyNumber.trim(),
      effectiveDate: effectiveDate || null,
      expiryDate: expiryDate || null,
      documentId,
      liabilityLimitCents: liabilityDollars.trim() === "" ? null : dollarsToCents(liabilityDollars),
      vesselName: vesselName.trim(),
      hullId: hullId.trim(),
      agentName: agentName.trim(),
      agentPhone: agentPhone.trim(),
      agentEmail: agentEmail.trim(),
    };
```
In the JSX, first child of the `FormShell` (before the insured-name label):
```tsx
      {canRead && (
        <CertificatePicker
          onDraft={applyDraft}
          attached={documentId ? { name: documentName || "Certificate", url: editing?.documentId === documentId ? `/api/v1/documents/${documentId}` : undefined } : null}
          onDetach={() => {
            setDocumentId(null);
            setDocumentName("");
            setFromCert(new Set());
            setNotes([]);
          }}
        />
      )}
      {notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800" aria-label="Notes from your certificate">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
```
Each existing label's text gets `<Tag k="insuredName" />` (etc.) after it, and each existing `onChange` calls `untag("…")` first. Then after the dates block add the new inputs:
```tsx
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">
          Liability limit (USD, each occurrence)<Tag k="liabilityLimit" />
        </span>
        <input
          id="policy-liabilityLimit"
          type="number"
          min="0"
          step="1"
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.liabilityLimit)}`}
          placeholder="e.g. 500000"
          value={liabilityDollars}
          onChange={(e) => {
            untag("liabilityLimit");
            fe.clearField("liabilityLimit");
            setLiabilityDollars(e.target.value);
          }}
        />
        <FieldError msg={fe.errors.liabilityLimit} />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Vessel name<Tag k="vesselName" /></span>
          <input id="policy-vesselName" className="w-full rounded-lg border border-slate-300 px-3 py-2" value={vesselName}
            onChange={(e) => { untag("vesselName"); setVesselName(e.target.value); }} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Hull ID (HIN)<Tag k="hullId" /></span>
          <input id="policy-hullId" className="w-full rounded-lg border border-slate-300 px-3 py-2" value={hullId}
            onChange={(e) => { untag("hullId"); setHullId(e.target.value); }} />
        </label>
      </div>
      <fieldset className="rounded-lg border border-slate-200 p-2">
        <legend className="px-1 text-xs text-slate-500">Agent or broker</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-xs text-slate-500">Name<Tag k="agentName" /></span>
            <input id="policy-agentName" className="w-full rounded-lg border border-slate-300 px-3 py-2" value={agentName}
              onChange={(e) => { untag("agentName"); setAgentName(e.target.value); }} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-slate-500">Phone<Tag k="agentPhone" /></span>
            <input id="policy-agentPhone" type="tel" className="w-full rounded-lg border border-slate-300 px-3 py-2" value={agentPhone}
              onChange={(e) => { untag("agentPhone"); setAgentPhone(e.target.value); }} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-slate-500">Email<Tag k="agentEmail" /></span>
            <input id="policy-agentEmail" type="email" className="w-full rounded-lg border border-slate-300 px-3 py-2" value={agentEmail}
              onChange={(e) => { untag("agentEmail"); setAgentEmail(e.target.value); }} />
          </label>
        </div>
      </fieldset>
```
Keep the `firstKey` focus list in `submit` in sync (`["insuredName", "expiryDate", "liabilityLimit"]`).

- [ ] **Step 7: Run the form tests, the existing insurance/vessel tests, and tsc**

Run: `pnpm --filter web test -- account/PolicyForm pages/MyInsurance pages/MyVessels vessels && pnpm --filter web exec tsc --noEmit`
Expected: PASS; tsc clean. (`MyInsurance.test.tsx` and `MyVessels.test.tsx` have no `features` on their `Me`, so the picker is hidden there and their flows are unchanged.)

- [ ] **Step 8: Commit**

```bash
git add web/src/lib/postForm.ts web/src/vessels/uploadPhoto.ts web/src/account
git commit -m "feat(web): fill the policy form from an insurance certificate

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 14: Web — the insurance summary shows the coverage and the certificate

**Files:**
- Modify: `web/src/people/InsuranceSummary.tsx`, and the three call sites that know the mode: `web/src/people/VesselCard.tsx`, `web/src/vessels/VesselPage.tsx`, `web/src/people/PersonPage.tsx` (`RecordDetails.tsx` passes the record's mode)
- Modify: `web/src/people/PersonPage.personal.test.tsx` (one case)

- [ ] **Step 1: The failing test** — in `web/src/people/PersonPage.personal.test.tsx` find the case that renders the Insurance section (the policies fixture) and extend its fixture with `liabilityLimitCents: 50000000, hullId: "ABC12345D404", documentId: "d1"`, then assert, after opening the card's details:
```tsx
    expect(screen.getByText("$500000.00")).toBeInTheDocument(); // lib/format's money() has no thousands separator
    expect(screen.getByText("ABC12345D404")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open the certificate/i })).toHaveAttribute("href", "/api/v1/documents/d1");
```
and the mirror in `PersonPage.admin.test.tsx` expecting `/api/v1/admin/documents/d1`.

- [ ] **Step 2: Run to see them fail**

Run: `pnpm --filter web test -- people/PersonPage`
Expected: FAIL (no such text / link).

- [ ] **Step 3: The summary**

In `web/src/people/InsuranceSummary.tsx`, extend `InsuranceLike`:
```ts
  documentId?: string | null;
  liabilityLimitCents?: number | null;
  vesselName?: string | null;
  hullId?: string | null;
  agentName?: string | null;
  agentPhone?: string | null;
  agentEmail?: string | null;
```
`InsuranceSummary` and `InsuranceCard` take `mode?: "personal" | "admin"` (default `"personal"`); `InsuranceCard` passes it down. In the `<dl>` after the expiry row:
```tsx
      {ins.liabilityLimitCents != null && <DetailRow label="Liability limit" value={money(ins.liabilityLimitCents)} />}
      {ins.vesselName && <DetailRow label="Vessel" value={ins.vesselName} />}
      {ins.hullId && <DetailRow label="Hull ID" value={ins.hullId} />}
      {(ins.agentName || ins.agentPhone || ins.agentEmail) && (
        <DetailRow label="Agent" value={[ins.agentName, ins.agentPhone, ins.agentEmail].filter(Boolean).join(" · ")} />
      )}
      {ins.documentId && (
        <DetailRow
          label="Certificate"
          value={
            <a className="underline" href={certificateUrl(mode, ins.documentId)} target="_blank" rel="noreferrer" aria-label="Open the certificate">
              Open
            </a>
          }
        />
      )}
```
with `import { money } from "../lib/format";` and, exported from the same file (pure, convention #20: the viewer's own area):
```ts
export function certificateUrl(mode: "personal" | "admin", documentId: string): string {
  return mode === "admin" ? `/api/v1/admin/documents/${documentId}` : `/api/v1/documents/${documentId}`;
}
```
Call sites: `VesselCard` already takes `mode` → pass it to `InsuranceSummary`; `VesselPage` admin branch passes `mode="admin"`; `PersonPage` passes its `mode` to `InsuranceCard`; `RecordDetails` passes `mode` from the record page's mode (`"admin"` for the admin record, else personal).

- [ ] **Step 4: Run the web gate**

Run: `pnpm --filter web test && pnpm --filter web build`
Expected: PASS; build clean.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat(web): the insurance summary shows the coverage and opens the certificate

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 15: Docs, the launch checklist, the final gate

**Files:**
- Modify: `CLAUDE.md`, `README.md`, `docs/prod-launch-checklist.md`

- [ ] **Step 1: CLAUDE.md**

Add a section after "Vessel conversations, the inbox and the vessel timeline":

```markdown
## Insurance certificate reading (built; migration 0087, `internal/insurance`)

A boater uploads their certificate of insurance (a PDF, or a photo of the card) and the
server reads the policy details with Claude into the policy form. The boater checks the
values and saves. The certificate stays linked to the policy. Spec:
`docs/superpowers/specs/2026-10-22-insurance-certificate-extraction-design.md`.

- **Credentials follow Anthropic's current guidance, and the code holds no key.** The Go
  client is built with no arguments (`anthropic.NewClient()`); the SDK reads
  `ANTHROPIC_API_KEY` (a **service account key** with an expiration, scoped to one
  workspace, the identity-backed form Anthropic recommends for a shared workload) or the
  Workload Identity Federation variables. Railway issues no workload identity token, so
  production uses the key. `config.ClaudeConfigured()` only checks that one of the variables
  is set. No credential ⇒ the route answers 503 and `Me.features.insuranceExtraction` is
  false, so the web hides the picker. `ANTHROPIC_MODEL` (default `claude-opus-5-5`) is the
  model; effort `low`, `max_tokens` 4096, structured outputs (a strict JSON schema, every
  field nullable), no citations (incompatible with the schema).
- **Cost and limits.** At most the first **4 pages** go to the model (`pdfcpu` trims; the
  stored file is whole). One read is about {FILL FROM THE LIVE TEST} input tokens on a
  one-page certificate, under 6 cents. `insurance_extractions` (global, identity-owned,
  non-RLS like `documents`) records every call that reached the model with its tokens;
  the limits are counted from it: **5 per person per day, 15 per 30 days, 200 per
  deployment per day** (`INSURANCE_EXTRACTION_DAILY_CAP`, 0 = none). Over a limit → 429
  `ErrorResponse` (`insurance.LimitMessage`). A request refused before the call writes no
  row. The check and the insert are not atomic (a cost bound, not a security rule).
- **The route** `POST /insurance-policies/extract` (hand-mounted multipart, `RequireTenant`
  + `RequireAuth`; `file`: PDF, JPEG, PNG, WebP; HEIC → 415, the input's `accept` makes an
  iPhone send JPEG; ≤ 10 MB) stores the file through `documents.Service.Upload` (the
  boater's document, deletable until finalized; an abandoned read leaves it, the owner's
  delete is the only cleanup), reads, records, and answers **200 `InsuranceExtraction`**
  `{documentId, readable, fields, notes}`. A failed read (timeout, API error, refusal, cut
  at `max_tokens`, bad JSON, not a certificate) is `readable: false` with the document kept.
  **Nothing is saved**: the boater's Save goes through the normal policy routes.
- **Schema (0087).** `insurance_policies` gains `document_id` (→ `documents`, SET NULL),
  `liability_limit_cents`, `vessel_name`, `hull_id`, `agent_name`, `agent_phone`,
  `agent_email`; the policy routes and `PermitInsurance` carry them. `InsurancePolicyInput.
  documentId` must be a document the caller owns (400 `field: documentId`); absent or null
  = no certificate. The harbormaster opens a certificate through the document usage-link,
  which gained the branch "the certificate of a policy linked to a vessel used here".
- **Feed:** `insurance.certificate_read` (minor, `CategoryVessels`, `recordPersonal`).
- **Tests:** `db/migrate_insurance_certificates_test.go`, `insurance/*_test.go` (the
  normalizer, the trim, the limits, the Claude request against a fake HTTP server, the
  service), `api/insurance_extract_e2e_test.go` (the fake reader; no test calls the network),
  web `account/PolicyForm.test.tsx`. **`insurance/live_test.go` runs only with
  `HARBOR_CLAUDE_LIVE_TEST=1`** and reads the fixtures in
  `docs/superpowers/specs/fixtures/coi/`, which hold real personal data and are in
  `.gitignore`: **never commit them.**
```
Also: in the Vessels section, where `insurance_policies` columns are listed, add "+ the 0087 certificate and coverage columns (see 'Insurance certificate reading')"; in Deployment → "Env (web service)" add `ANTHROPIC_API_KEY` (a service account key; empty ⇒ certificate reading off), `ANTHROPIC_MODEL`, `INSURANCE_EXTRACTION_DAILY_CAP`; in the secret-rotation runbook's inventory list add `ANTHROPIC_API_KEY` (rotate in the Claude Console: create the new service account key, set it, redeploy, delete the old). Fill the token figure from Task 12's log.

- [ ] **Step 2: README**

In the env/setup section near `POSTMARK_API_TOKEN`, add one line: certificate reading needs `ANTHROPIC_API_KEY` (a service account key from the Claude Console); without it the policy form has no picker.

- [ ] **Step 3: The launch checklist**

In `docs/prod-launch-checklist.md` add, under the existing per-feature sections: a service account key created with an expiration and scoped to the production workspace, set on the production `web` service (a different key on staging); `/admin` → My insurance → the picker shows; one real certificate read on staging and the row in `insurance_extractions` with its tokens; a sixth read in a day answers 429.

- [ ] **Step 4: The whole gate**

Run: `cd backend && go vet ./... && go test ./... -timeout 1500s && cd .. && pnpm --filter web test && pnpm --filter web build && git status --short docs/superpowers/specs/fixtures/`
Expected: all PASS; the last command prints nothing (the fixtures stay ignored).

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md README.md docs/prod-launch-checklist.md
git commit -m "docs: insurance certificate reading

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 6: Push to staging** (the user's standing rule: finished features go to `staging`)

```bash
git push origin staging
```
Then set `ANTHROPIC_API_KEY` (a staging service account key) and, if wanted, `ANTHROPIC_MODEL` on the staging `web` service, let it deploy, and check `/api/v1/health` is 200 on `staging.harbormaster.boats`, and that `GET /auth/me` on the tenant host reports `features.insuranceExtraction: true`.
