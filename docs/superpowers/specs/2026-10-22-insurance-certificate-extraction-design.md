# Insurance certificate reading — design

Date: 2026-10-22. Status: built.

Truth notes (the code is the authority where this text differs): the route is in the OpenAPI
paths with a stub handler (the depth-survey pattern); the service detects the file type from
the bytes and ignores the browser's header; `Upload` has no content type; strings are counted
in runes; the limit check and the insert are atomic (an advisory lock, then a `pending` row).

## What this is

A boater uploads their certificate of insurance (a PDF, or a photo of the card) and the
server reads the policy details out of it. The policy form is filled in for them. The boater
checks the values and presses Save. The certificate stays attached to the policy as proof of
coverage, for the boater and for the harbormaster.

The reading is done by Claude (the Anthropic API) on the server, from one request, with a
strict JSON schema. Nothing is parsed in the browser, and the browser never decides a value.

Out of scope: reading a vessel's registration or a driver's license (the same service can
take them later); a minimum-coverage rule per municipality (the liability limit is stored so
that rule can come later); finalizing the certificate at grant (vessel documents are a noted
follow-up in "Document requirements"); a harbormaster reading a certificate for a customer;
HEIC decoding.

## Decisions

- **The boater confirms. The server never saves a policy from a certificate on its own.**
  The read returns a draft. Only Save writes a policy, through the existing create and update
  routes, with the same validation as a typed policy.
- **The certificate is kept and linked.** A policy gains `document_id`. The file lives in the
  existing `documents` store. The harbormaster opens it through the document usage-link.
- **The reader is behind an interface.** `insurance.CertificateReader` has one method,
  `Read(ctx, file) (Draft, error)`. The Claude reader is one implementation; the tests use a
  fake. No test calls the network.
- **Credentials follow Anthropic's current guidance, and the code holds no key.** The Go
  client is built with no arguments. It reads `ANTHROPIC_API_KEY` (a **service account key**
  with an expiration, the identity-backed form Anthropic recommends for a shared workload) or,
  when a platform issues an OIDC token, the Workload Identity Federation variables. Railway
  issues no workload identity token today, so production uses the service account key stored
  in Railway. Moving to WIF later is a change of env vars, not of code.
- **Cost is bounded three ways:** at most 4 pages per read, a low effort setting, and hard
  limits per person and per deployment (see "Limits"). The model is a config value.
- **A read that fails costs the person nothing more than a message.** The upload is kept, the
  form stays open, and the boater types the values. The feature degrades to today's form.

## Credentials, model and cost

- `cmd/server/main.go` builds the reader only when a credential is present:
  `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, or the WIF set (`ANTHROPIC_FEDERATION_RULE_ID`
  with its companions). `config.Config` exposes `ClaudeConfigured() bool` for this check and
  **does not read the key's value** into the config struct; the SDK reads the environment
  itself. With no credential the extract route answers **503** `ErrorResponse` and `Me`
  reports the feature off, so the web hides the picker.
- `ANTHROPIC_MODEL` (default `claude-opus-5-5`) is the model id. Changing to a cheaper model
  is a config change. The request uses `output_config.effort = low` (a lookup, not reasoning)
  and `max_tokens` 4096. Thinking is left at the model's default (it cannot be turned off on
  this model), and its tokens count against `max_tokens`, so the ceiling leaves room. A
  response with `stop_reason == "max_tokens"` is a **failed read**, never parsed: a cut JSON
  text could still decode into a partly filled draft.
- The request has no server-side refusal fallback: the Go SDK's normal endpoint has no
  typed field for it, a refusal of an insurance certificate is rare, and a refusal is simply
  a failed read (the person types the values). The call stays on the GA endpoint, no beta.
- **Pages:** the server counts the PDF's pages with `pdfcpu` (pure Go) and, when there are
  more than 4, writes a trimmed copy of pages 1 to 4 for the model. The stored document is the
  whole file; only the model input is trimmed. The note "Only the first 4 pages were read."
  is added to the draft. An image is sent as is (one page). An encrypted PDF or one pdfcpu
  cannot open → a failed read (the file is still stored).
- **Estimate** (Opus 5.5, $4 per million input tokens, $20 per million output): a certificate
  page is about 2,000 to 3,000 tokens, so one read is at most about 12,000 input tokens plus
  about 300 output tokens, under 6 cents. With the limits below, the deployment spends at
  most about $12 a day.
- Every call records `input_tokens` and `output_tokens` from the response `usage` on its
  `insurance_extractions` row, so the cost is checkable in the database.

## Limits

A new **global** table (non-RLS, identity-owned, like `documents`):

```sql
CREATE TABLE insurance_extractions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id    uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    document_id    uuid REFERENCES documents(id) ON DELETE SET NULL,
    model          text NOT NULL,
    status         text NOT NULL CHECK (status IN ('pending','ok','failed')),
    input_tokens   integer NOT NULL DEFAULT 0,
    output_tokens  integer NOT NULL DEFAULT 0,
    duration_ms    integer NOT NULL DEFAULT 0,
    error          text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_insurance_extractions_identity_created ON insurance_extractions (identity_id, created_at);
CREATE INDEX idx_insurance_extractions_created ON insurance_extractions (created_at);
```

- A row is written for every call that **reached the model** (`ok` or `failed`). A request
  refused before the call (bad type, too large, over a limit, no credential) writes no row,
  so a broken upload does not spend the allowance.
- Limits, checked before the call, counted from this table:
  - **5 per person per 24 hours**, **15 per person per 30 days** (constants in
    `internal/insurance/limits.go`).
  - **200 per deployment per 24 hours**, from `INSURANCE_EXTRACTION_DAILY_CAP` (default 200;
    `0` = no cap). This is the stop-loss.
- Over a limit → **429** `ErrorResponse` with `field: file`:
  "You have reached today's limit for reading certificates. Type the details, or try again
  tomorrow." The per-30-days and the deployment cap use their own sentences
  (`LimitMessage`, pure, tested).
- The check and the insert ARE atomic: `reserve` takes a per-person advisory lock, counts,
  and inserts a `pending` row before the model call. `finish` sets `ok` or `failed`. A
  pending row counts toward the limits.

## Schema (migration 0087)

`insurance_policies` gains:

| Column | Type | Meaning |
|---|---|---|
| `document_id` | `uuid REFERENCES documents(id) ON DELETE SET NULL` | the certificate |
| `liability_limit_cents` | `bigint` (nullable) | liability (P&I) limit each occurrence |
| `vessel_name` | `text NOT NULL DEFAULT ''` | the insured vessel as the certificate names it |
| `hull_id` | `text NOT NULL DEFAULT ''` | the hull identification number |
| `agent_name` | `text NOT NULL DEFAULT ''` | the producer / agent |
| `agent_phone` | `text NOT NULL DEFAULT ''` | |
| `agent_email` | `text NOT NULL DEFAULT ''` | |

Plus the `insurance_extractions` table above. Down drops the table and the columns; it
refuses while any `insurance_extractions` row exists (the usage record is evidence of spend).

`vessel_name` on the policy is the certificate's text and is **not** linked to a `vessels`
row. A later change may match it to the boater's vessels; this one does not.

## API

### `POST /insurance-policies/extract` (hand-mounted multipart, `RequireTenant` + `RequireAuth`)

The guard matches the other self-service insurance routes (apex → 404), so the feed row
always has a municipality. Like `/documents`: multipart `file`, read with
`MultipartReader` + `MaxBytesReader` and **buffered in memory** (the bytes are needed three
times: the page count and trim, the base64 for the model, and the store). In the
OpenAPI paths (`extractInsurance`) with a stub strict handler, hand-mounted like depth-survey,
and its **response schema is in the spec**
(`InsuranceExtraction`) so the web consumes generated types.

Steps, in order:

1. Credential present, else **503**.
2. Type, detected from the bytes (not the browser header), in `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, else **415**
   "Use a PDF, JPEG or PNG." (HEIC is accepted by the document store but not by the model;
   the input's `accept` list makes an iPhone convert it to JPEG, as the vessel photos do.)
   Size ≤ 10 MB, else **413**.
3. Limits, else **429**.
4. Store the file through `documents.Service.Upload` (owner = the identity, no tenant, no
   expiry). The document is the boater's, deletable until finalized, exactly like a field
   upload. A read that fails or a draft the boater abandons leaves the document in place;
   the owner's `DELETE /documents/{id}` is the only cleanup. No garbage collection.
5. Trim to 4 pages (PDF only), call the reader with a **60 s** timeout, insert the
   `insurance_extractions` row (`ok` or `failed`, with tokens and duration).
6. Normalize (below) and answer **200** `InsuranceExtraction`:

```yaml
InsuranceExtraction:
  required: [documentId, fields, notes, readable]
  properties:
    documentId: uuid                 # always set: the stored file
    readable: boolean                # false → the model could not read it; fields are all null
    fields:                          # every value nullable; null = not found
      insuredName, provider, policyNumber: string | null
      effectiveDate, expiryDate: YYYY-MM-DD | null
      liabilityLimitCents: integer | null
      vesselName, hullId, agentName, agentPhone, agentEmail: string | null
    notes: [string]                  # plain sentences for the boater
```

A failed read (timeout, API error, refusal, unparseable answer, not a certificate) is a
**200 with `readable: false`** and one note: "We could not read this certificate. Type the
details." The document id is still returned so the file can stay attached. A 4xx/5xx is only
for the refusals in steps 1 to 3.

### The reader's request

- System text (frozen, no dates or ids in it, so it is cache-stable if it ever grows): the
  task, the fields, the rules: copy values exactly as printed; dates as `YYYY-MM-DD`; money
  as whole dollars; when the document is not a proof of insurance, say so; when several
  insured names are listed, return all of them joined with " & "; prefer the **liability /
  protection and indemnity each-occurrence** limit over hull or medical amounts; the policy
  effective and expiration dates, never the certificate's issue date.
- User content: the document block (PDF or image) then one short text block.
- `output_config.format`: a JSON schema with `additionalProperties: false`, every field
  `required`, nullable through `anyOf` with `null`; `isProofOfInsurance: boolean`;
  `warnings: [string]` (at most a few sentences the boater should see, e.g. "The certificate
  lists four insured names."); dates with `format: date`.
- The Go struct for the answer lives in `internal/insurance/claude.go`; the schema is
  written by hand (the restrictions forbid most keywords, so a generator is not worth it).

### Normalization (pure, `internal/insurance/normalize.go`, tested)

- Dates: accept `YYYY-MM-DD`; also `Jun 10, 2024`, `06/10/2024`, `10 Jun 2024` in case the
  model copies the print; invalid → null + a note.
- Money: `"$500,000"`, `"500000"`, `"1,076,000.00"` → cents; anything else → null + a note.
- Strings are trimmed and NUL-free (`strings.ToValidUTF8`); each at most 200 characters.
- `expiryDate < effectiveDate` → both kept, plus the note "The dates look reversed. Check
  them." An expired certificate adds "This certificate expired on {date}."
- `isProofOfInsurance == false` → `readable: false` with the note "This does not look like a
  certificate of insurance."

### Policy routes

`InsurancePolicyInput` gains optional `documentId` (uuid, nullable), `liabilityLimitCents`
(integer ≥ 0, nullable), `vesselName`, `hullId`, `agentName`, `agentPhone`, `agentEmail`
(strings, ≤ 200). `InsurancePolicy` returns them all (`documentId` null when none).
The update is a full overwrite, as today, and the generated Go type cannot tell `null` from
absent: **absent or null = no certificate** (the document is not deleted). `PolicyForm`
always sends the full body, so nothing extra is needed. The **handler** checks that
`documentId` names a document owned by the caller (`documents.Service.Meta` →
`IdentityID`, like `canAccessDocument`; `vessels.Service` does not import `documents`);
else **400** `field: documentId`. The admin reads (`GET /admin/users/{id}/insurance`, the permit record's
`PermitInsurance`) carry the new fields too.

### Who may open the certificate

- The owner: `GET /documents/{id}` as today.
- The harbormaster: `GET /admin/documents/{id}` through the usage-link, extended. A document
  is referenced at a municipality when it is in a `field_values` (today) **or** it is the
  `document_id` of a policy whose vessel is used at the municipality (an application or
  permit there). `DocumentReferencedInTenant` gains that OR branch, rooted in the RLS-scoped
  tables, so no cross-tenant leak.

### `Me.features`

`Me` gains `features: { insuranceExtraction: boolean }` (required object, additive). The web
shows the picker only when true.

## Web

- **`PolicyForm`** (both homes: My insurance, and inline in the vessel form) gets a
  **"Fill from your insurance certificate"** block at the top when the feature is on: a file
  input (`accept="application/pdf,image/jpeg,image/png,image/webp"`), "Reading…" while the
  request runs (the button disabled; a cancel is not offered, the request is short), then:
  - the inputs are filled from `fields` (only non-null values; a value the boater already
    typed is **replaced**, since they asked for the fill), each filled input marked with a
    small "From your certificate" tag until the boater edits it;
  - the `notes` shown as an inline list (persistent, convention #14);
  - the certificate shown as "Certificate: {file name} · ✕" (✕ clears `documentId` and the
    tags; it does not delete the upload);
  - `readable: false` → the inline message, the file still attached.
  The form gains inputs for the new fields: liability limit (dollars ↔ cents, like the
  permit-type price), vessel name, hull id, and an "Agent" group (name, phone, email).
  Save sends the full `InsurancePolicyInput` with `documentId`. Editing an existing policy
  shows "Certificate: open" + "Replace" (a new read) or ✕.
- The upload call is `uploadCertificate(file)` in `web/src/account/certificate.ts` — one
  multipart helper, like `uploadVesselPhoto`. A 429/503/415/413 shows the server's message
  under the picker (`role="alert"`).
- **`InsuranceSummary` / `InsuranceCard`** (`web/src/people/`) show liability limit, vessel,
  hull id, agent, and a **"Certificate"** link, built for the viewer's area: personal →
  `/api/v1/documents/{id}`, admin → `/api/v1/admin/documents/{id}` (convention #20).
- `MyInsurance` and the vessel form change only through `PolicyForm`.

## Feed (convention #21)

- New kind **`insurance.certificate_read`** (`CategoryVessels`, minor): "{Name} uploaded an
  insurance certificate" (detail: `documentId`, `readable`). Recorded with `RecordNow` to the
  request's municipality, like the other global insurance writes (`api/feed_people.go`).
- `insurance.added` / `insurance.updated` are unchanged; their detail gains `documentId` when
  set.

## Failures

| Case | Answer |
|---|---|
| No credential | 503, picker hidden anyway |
| Wrong type / too large | 415 / 413 with the message under the picker |
| Over a limit | 429 with the limit sentence |
| Model timeout, API error, refusal, bad JSON | 200 `readable: false`, row `failed` with `error` |
| Not a certificate | 200 `readable: false`, note says so |
| Document store failure | 500 through `writeAPIError` (logged with `req=`) |

Every path through the handler logs `req=<id>`, the status and, on failure, the cause
(convention #9). The model's answer text is never logged (it holds personal data); the error
string on the row is the SDK's error class and status, not the body.

## Tests

- `db/migrate_insurance_certificates_test.go`: 0087 up and down, the down refusal while a
  row exists.
- `insurance/normalize_test.go`, `insurance/limits_test.go` (window math, `LimitMessage`),
  `insurance/pdf_test.go` (page count, the 4-page trim, an encrypted file fails cleanly;
  the inputs are small PDFs generated in the test with pdfcpu, no fixture).
- `insurance/claude_test.go`: the request builder against a fake HTTP server (the model id,
  effort, the document block, the schema shape, no beta header, and that the response JSON
  is decoded) — the same pattern as the Stripe provider contract tests.
- `api/insurance_extract_e2e_test.go` with the **fake reader**: 503 with no reader; 415 /
  413; a read fills the draft and stores the document and the row with tokens; `readable:
  false` on a reader error (row `failed`); the 5-per-day limit → 429 on the sixth and the
  deployment cap; save a policy with `documentId` + the new fields; another person's
  `documentId` → 400; the owner opens the certificate; the harbormaster opens it only once
  the vessel is used at the municipality (and a second municipality gets 404); `Me.features`;
  the feed kind (the coverage test).
- `insurance/live_test.go`: runs only when `HARBOR_CLAUDE_LIVE_TEST=1` and the fixtures
  folder exists. Reads each fixture and asserts the known values (policy number, dates, the
  $500,000 liability limit, the hull id). It is the one test that spends money; it is for
  the developer's machine, never CI.
- Web: `account/PolicyForm.test.tsx` (feature off → no picker; a read fills and tags the
  inputs, shows notes, Save sends `documentId` and the new fields; `readable: false`; a 429
  message; ✕ detaches), the InsuranceSummary cases in `people/PersonPage.*.test.tsx`.

## Fixtures

`docs/superpowers/specs/fixtures/coi/` holds four real documents from one boater (two
certificates, an ID card sheet, the policy wording). They contain real names, an address, a
policy number and a hull number. The folder is in `.gitignore` and **must never be
committed**. The live test reads them in place. If redacted copies are wanted in the repo
later, make them by hand and review them before adding.

## Config and deploy

New env vars on the `web` service, both environments: `ANTHROPIC_API_KEY` (a **service
account key** scoped to one workspace, with an expiration, from the Claude Console; staging
and production each get their own), optional `ANTHROPIC_MODEL`, optional
`INSURANCE_EXTRACTION_DAILY_CAP`. The key is a secret: it joins the rotation runbook list.
Dependencies: `github.com/anthropics/anthropic-sdk-go` and `github.com/pdfcpu/pdfcpu`.
No image change (pure Go).

## CLAUDE.md

The change adds an "Insurance certificate reading" section (credentials convention, model
config, limits, the table, the routes, the usage-link extension, the fixture rule) and the
env vars to Deployment; it updates the Vessels section's insurance policy columns and the
`Me` schema note.
