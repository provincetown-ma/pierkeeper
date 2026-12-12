# Authority research

> Authority facts store open, typed municipal harbor data with sources for every New England town (#424). Update this file in the same change as the code it describes (convention #12).

## Overview and database schema

Every New England town in [`towns`](../../backend/migrations/0108_towns.up.sql) can store harbor facts, whether the town is a PierKeeper customer or not. Both [`authority_fields`](../../backend/migrations/0140_authority_facts.up.sql) and `authority_facts` are platform tables. They carry no `tenant_id` column and no row-level security. The service uses `store.Queries()` and `store.WithTx`, never `WithTenantTx`.

Migration `0140_authority_facts` creates two tables:

- `authority_fields`: defines each field key in `<group>.<snake_case>` format, `label`, `group_key`, `value_type`, optional `unit`, `is_public`, `comparable`, `state` (`proposed`, `approved`, `rejected`), `built_in`, `sort_order`, and proposer and reviewer fields referencing `identities(id)`.
- `authority_facts`: links a row to a town via `town_geoid` (`REFERENCES towns(geoid) ON DELETE CASCADE`) and to a field via `field_key` (`REFERENCES authority_fields(key)`). Each row stores `value` (`jsonb`), `qualifiers` (`jsonb`), canonical `qualifier_key`, `display_order` (integer, default `0`), `source_url`, `source_kind` (`official`, `state`, `vendor_portal`), `linked_from_url`, `quote` (maximum `300` characters), `read_at`, `last_confirmed_at`, `confidence` (`0` to `1`), `state` (`proposed`, `approved`, `rejected`, `superseded`), `auto_approved`, `edited_by_reviewer`, `rejection_reason`, proposer and reviewer identity references (`identities(id)`), `superseded_by_fact_id`, and `superseded_at`.

A partial unique index enforces at most one `approved` fact per `(town_geoid, field_key, qualifier_key)` slot. `office.official_website` stays independent of `towns.website`.

## Field catalog

Fields belong to one of six groups: `office`, `moorings`, `slips`, `transient`, `launch_ramp`, and `links`. Each field uses one of eight value types: `text`, `link`, `phone`, `email`, `boolean`, `number`, `date_range`, and `rate`.

Migration `0140_authority_facts` seeds `31` built-in fields with `state = 'approved'` and `is_public = true`:

| Group | Key | Value type | Comparable |
|---|---|---|---|
| `office` | `office.official_website` | `link` | `false` |
| `office` | `office.harbor_page` | `link` | `false` |
| `office` | `office.phone` | `phone` | `false` |
| `office` | `office.email` | `email` | `false` |
| `office` | `office.address` | `text` | `false` |
| `office` | `office.hours` | `text` | `false` |
| `office` | `office.vhf_channels` | `text` | `false` |
| `moorings` | `moorings.how_to_get` | `text` | `false` |
| `moorings` | `moorings.application_link` | `link` | `false` |
| `moorings` | `moorings.waitlist` | `boolean` | `true` |
| `moorings` | `moorings.waitlist_link` | `link` | `false` |
| `moorings` | `moorings.waitlist_standings_link` | `link` | `false` |
| `moorings` | `moorings.waitlist_fee` | `rate` | `true` |
| `moorings` | `moorings.seasonal_fee` | `rate` | `true` |
| `moorings` | `moorings.fees_link` | `link` | `false` |
| `slips` | `slips.how_to_get` | `text` | `false` |
| `slips` | `slips.application_link` | `link` | `false` |
| `slips` | `slips.waitlist` | `boolean` | `true` |
| `slips` | `slips.waitlist_link` | `link` | `false` |
| `slips` | `slips.waitlist_standings_link` | `link` | `false` |
| `slips` | `slips.waitlist_fee` | `rate` | `true` |
| `slips` | `slips.seasonal_fee` | `rate` | `true` |
| `slips` | `slips.fees_link` | `link` | `false` |
| `transient` | `transient.booking_method` | `text` | `false` |
| `transient` | `transient.booking_link` | `link` | `false` |
| `transient` | `transient.season` | `date_range` | `true` |
| `transient` | `transient.night_rate` | `rate` | `true` |
| `launch_ramp` | `launch_ramp.fee` | `rate` | `true` |
| `launch_ramp` | `launch_ramp.link` | `link` | `false` |
| `links` | `links.regulations` | `link` | `false` |
| `links` | `links.forms` | `link` | `false` |

## State machines and superseding

`authority_fields` allows one transition from `proposed`: to `approved` or `rejected`. `rejected` is terminal.

`authority_facts` allows `proposed` to `approved` or `rejected`, and `approved` to `superseded` or `rejected`. Both `rejected` and `superseded` are terminal.

The service enforces these rules inside `store.WithTx`:

1. Proposing a fact validates the value against the field's `value_type`, validates `source_url` (`http` or `https`), validates `quote` length, and computes a canonical `qualifier_key`.
2. Approving a fact requires the target field to be in `approved` state (`ErrFieldNotApproved` otherwise).
3. Approving a fact acquires an advisory transaction lock on `(town_geoid, field_key, qualifier_key)`.
4. If an `approved` fact occupies the slot, the transaction marks that prior fact as `superseded` with `superseded_by_fact_id` and `superseded_at` before promoting the new fact.

## Rate model and reference-vessel comparison

A `rate` value in [`backend/internal/authorityfacts`](../../backend/internal/authorityfacts/pricing.go) stores:

- `amount_cents`: integer `>= 0`.
- `period`: `season`, `year`, `month`, `week`, `night`, `hour`, or `once`.
- `basis`: `per_vessel` or `per_foot`.
- Optional paired `base_length_ft` (`> 0`) and `overage_cents_per_ft` (`>= 0`).
- Optional `minimum_cents` (`>= 0`).

`RatePriceCents` calculates one period in integer cents for a given vessel length. For `per_vessel`, vessels above `base_length_ft` add `overage_cents_per_ft` per extra foot. For `per_foot`, feet up to `base_length_ft` use `amount_cents`, and feet above `base_length_ft` use `overage_cents_per_ft`. When `minimum_cents` is set, the function returns at least `minimum_cents`.

`SeasonalPriceCents` converts a rate to a seasonal integer cent total:

- `season` and `year`: `1x`.
- `month`: `5x` by default (configurable via `SeasonalOptions`).
- `week`: `22x` by default (configurable via `SeasonalOptions`).
- `night`, `hour`, and `once`: returns `ErrNotSeasonalRate`.

Qualifiers use strict keys: `residency` (`resident`, `non_resident`, `taxpayer`, `non_taxpayer`), `vessel_type` (`powerboat`, `sailboat`, `dinghy`, `kayak`, `pwc`, `other`), `use` (`recreational`, `commercial`), `min_length_ft`, `max_length_ft`, and `location` (maximum `120` characters). During comparison, `taxpayer` matches `resident`, and `non_taxpayer` matches `non_resident`. `MatchRateCandidates` and `CompareFieldByReferenceVessel` return all matching priced options sorted by price and the lowest price in cents.

## Personal-data rules

Office fields store generic municipal office contacts only. [`backend/internal/authorityfacts/validators.go`](../../backend/internal/authorityfacts/validators.go) enforces these deterministic checks before saving or approving:

- `office.email` refuses consumer webmail domains and their subdomains (`gmail.com`, `mail.gmail.com`, `yahoo.com`, `hotmail.com`, `outlook.com`, `icloud.com`, `aol.com`, `proton.me`, and related consumer domains).
- `office.email` refuses `+` addressing and requires generic department local-part tokens such as `harbormaster`, `harbor`, `marine`, `moorings`, `office`, `clerk`, or `info`.
- All `office.*` fields refuse display-name email syntax (`Name <email>`), person titles (`Mr.`, `Mrs.`, `Ms.`, `Dr.`, `Capt.`, `Captain`, `Chief`), and contact prefixes (`Attn:`, `C/O`, `Contact:`), while allowing street suffixes such as `123 Harbor Dr. Suite 2`.
- `office.phone` inspects the raw input before [`phone.Normalize`](../../backend/internal/phone/phone.go) converts it to E.164 (without phone extensions). It refuses mobile or personal markers (`cell`, `mobile`, `sms`, `text`, `txt`, `personal`, `(c)`, `[c]`, `c:`, `c.`, `m:`, `m.`).
- All URL fields (`link`, `source_url`, `linked_from_url`) require `http` or `https` with a domain name, and refuse userinfo (`user@host`), IP literals, and whitespace or control characters.

## Research API for external agents (#425)

Migration [`0141_towns_coastal`](../../backend/migrations/0141_towns_coastal.up.sql) adds `coastal boolean NOT NULL DEFAULT false` to `towns` (synced from Census TIGER/Line `COASTLINE`; `harbor_app` keeps `SELECT` only). Migration [`0142_authority_research_submissions`](../../backend/migrations/0142_authority_research_submissions.up.sql) creates the platform table `authority_research_submissions` with no row-level security.

External agents authenticate at the platform root (`/api/v1/research/*`) with an API key carrying scope `research` (#423). [`auth.CSRF`](../../backend/internal/auth/middleware.go) exempts `/api/v1/research/`, and `requireAgentKey` returns `404` when a request arrives under `/<slug>/api/v1/research/*`.

- `GET /api/v1/research/queue` (`?limit=`, default `20`, max `100`): excludes customer Authorities (`tenants.town_geoid IS NOT NULL`) and hidden towns (`towns.hidden = true`). It orders by `research_requested_at IS NOT NULL`, `source_changed_at IS NOT NULL`, coastal Massachusetts towns (`state = 'MA' AND coastal`), other coastal New England towns, inland towns, never researched first (`last_researched_at IS NULL`), researched more than `30` days ago, oldest `last_researched_at` (derived from `authority_research_submissions`), `name`, and `geoid`.
- `GET /api/v1/research/authorities/{slug}/facts`: resolves `towns.suggested_slug`, returns town metadata (`officialDomain`, `coastal`, `website`, `isCustomer`), current `approved` facts, and the field registry.
- `POST /api/v1/research/authorities/{slug}/submissions`: returns `409` for a customer Authority. It validates source domains without live HTTP fetches and enforces #424 personal-data checks on facts, proposed fields, and `notes`.

Source rules (no HTTP fetches):

1. Resolve the town official domain from its approved `office.official_website` fact, else `towns.website`. In bootstrap mode (neither exists), the submission may propose `office.official_website` and cite that domain.
2. Accept exact hosts or subdomains of the official domain (`source_kind = 'official'`) or New England state and federal maritime domains (`mass.gov`, `ct.gov`, `maine.gov`, `nh.gov`, `ri.gov`, `vermont.gov`, `noaa.gov`, `uscg.mil`; `source_kind = 'state'`).
3. Accept allowlisted municipal vendor portals (`dockwa.com`, `lynxlog.com`, `onlinemooring.com`, `ecode360.com`, `municode.com`, `civicplus.com`, `opengov.com`, `viewpointcloud.com`, `unipaygold.unibank.com`, `cityhallsystems.com`) only when `linkedFromUrl` is on the official or state domain (`source_kind = 'vendor_portal'`).
4. Refuse all other sources with `400 ErrorResponse { message, field }` naming the fact and rule.

Each accepted submission runs in one `store.WithTx` transaction: it inserts `proposed` fields and `proposed` facts, updates `last_confirmed_at` on `confirmedFactIds` (approved facts for that town only, without changing values), clears `source_changed_at`, `source_change_reason`, and `research_requested_at` in `authority_research_state`, writes one `authority_research_submissions` row, and writes one `platform_audit_log` row (`research.submission.create`) with no `activity_feed` row. See [the agent procedure](../process/authority-research.md) and [the submission JSON Schema](../../openapi/research-submission-v1.schema.json).

## Daily source checks (#426)

Migration [`0143_authority_source_checks`](../../backend/migrations/0143_authority_source_checks.up.sql) adds two platform tables without row-level security:

- `authority_sources`: stores one row per normalized `url`, `etag`, `last_modified`, `content_hash`, `content_type`, `format` (`html` or `pdf`), `last_status`, `last_checked_at`, `last_changed_at`, `error_count`, and `last_error`.
- `authority_research_state`: stores `source_changed_at`, `source_change_reason`, and `research_requested_at` keyed by `town_geoid` (`REFERENCES towns(geoid) ON DELETE CASCADE`).

[`SourceChecker`](../../backend/internal/authorityfacts/source_checker.go) runs daily in [`cmd/server/main.go`](../../backend/cmd/server/main.go). Setting `SOURCE_CHECKER_DISABLED=true` or `DISABLE_SOURCE_CHECKER=true` disables it. Railway PR review environments also disable it in `applyPreview`.

1. `SourceChecker.RunOnce` acquires a PostgreSQL session advisory lock (`pg_try_advisory_lock`) on one pooled connection and releases it on exit.
2. It lists normalized URLs cited by at least one `approved` fact that were not checked within `23` hours.
3. [`SourceFetcher`](../../backend/internal/authorityfacts/source_checker.go) sends conditional `GET` requests (`If-None-Match`, `If-Modified-Since`) with user agent `PierKeeper-SourceCheck/1.0 (+https://pierkeeper.com)`, a `20`-second timeout, and a `10` MB body limit.
4. The dialer and `CheckRedirect` (maximum `5` hops) allow only `http` and `https` and block loopback, private, link-local, cloud metadata, CGNAT, multicast, unspecified, and IPv4-mapped IPv6 addresses.
5. A per-domain limiter waits at least `3` seconds between requests to one domain.
6. The worker never holds a database transaction during HTTP fetches. It logs database errors with `slog.ErrorContext` and remote website failures with `slog.WarnContext`.
7. For HTML pages, `ExtractHTMLVisibleText` excludes `<head>`, `<script>`, `<style>`, `<noscript>`, `<template>`, and `<svg>` and normalizes whitespace before SHA-256 hashing. For PDF files, it hashes raw PDF bytes.
8. First baseline checks and unchanged responses (`304` or matching hash, including same-page `http`/`https` or trailing-slash redirects) reset `error_count` to `0` and update `last_confirmed_at` on every `approved` fact citing that URL.
9. Changed content hashes or redirects to a different host, path, or query update `authority_sources` and mark every affected town in `authority_research_state` with `source_changed_at`.
10. Fetch errors increment `error_count` at most once per `23`-hour window and mark affected towns after `3` separate daily failures (`error_count >= 3`).

## Console review and auto-approve (#427)

Migration [`0144_research_settings`](../../backend/migrations/0144_research_settings.up.sql) creates the singleton platform table `research_settings` (`id = 1`, `auto_approve_enabled` default `false`, `auto_approve_threshold` default `0.900`, `updated_at`, `updated_by_identity_id`) with no row-level security and `harbor_app` CRUD grants.

- **Auto-approve during submission:** Inside `SubmitResearch`'s transaction, when `auto_approve_enabled` is `true`, each proposed fact whose `confidence >= auto_approve_threshold`, whose field is already `approved`, and whose `source_kind` is `official` or `state` is approved automatically (`auto_approved = true`), superseding any prior `approved` fact on `(town_geoid, field_key, qualifier_key)` and writing `authority_fact.auto_approve` to `platform_audit_log`. Facts on `proposed` fields, `vendor_portal` sources, or below the threshold stay `proposed` for manual review.
- **Authority research status priority:** Console endpoints compute each town's `researchStatus` in strict priority order:
  1. `needs_review` (pending proposed facts plus town-associated proposed fields > 0; returns exact `needsReviewCount`)
  2. `source_changed` (`source_changed_at IS NOT NULL`)
  3. `queued` (`research_requested_at IS NOT NULL`)
  4. `up_to_date` (`last_researched_at IS NOT NULL`)
  5. `not_researched`
- **Review safety:** Approving a fact on a non-`approved` field returns `400 ErrorResponse { message, field: "fieldKey" }`. Manual adds and edits reuse `#424` typed validators, `http`/`https` URL checks, and personal-data rules. Rejecting or removing an `approved` fact unpublishes it without republishing any older `superseded` fact.

## Public Town Sheet facts (#429)

- **Endpoint (`GET /api/v1/towns/{geoid}/facts`):** Mounted outside `RequireTenant` and `RequireAuth` with `Cache-Control: private, max-age=60` on `200` responses. Reads through `store.Queries()` without `WithTenantTx`.
- **Validation and visibility:** Validates a 10-digit `geoid` (`400 ErrorResponse { message, field: "geoid" }`). Returns `404` for unknown towns and hidden unlinked towns (`towns.hidden = true` with no linked tenant). Customer Authorities (`tenants.town_geoid IS NOT NULL`) return `isCustomer: true`, `checkedAt: null`, and empty arrays.
- **Filtering, ordering, and summaries:** Non-customer towns return only rows where `authority_facts.state = 'approved'`, `authority_fields.is_public = true`, and `authority_fields.state = 'approved'`, ordered within each group (`moorings`, `slips`, `transient`, `launchRamp`, `office`, `links`) by `display_order ASC`, `sort_order ASC`, `created_at ASC`. Rate facts include server-computed summary lines (`summary`), link values and `sourceUrl` are sanitized to `http` or `https`, and `checkedAt` reports the maximum `last_confirmed_at` across shown facts.

## Authority logos (#445)

Migration [`0145_authority_logos`](../../backend/migrations/0145_authority_logos.up.sql) adds the platform table `authority_logos` (no row-level security, `harbor_app` CRUD grants). Partial unique indexes enforce at most one `approved` logo and one `proposed` logo per `town_geoid`.

- **Validation and SVG sanitization:** [`ValidateAndSanitizeLogo`](../../backend/internal/images/logo.go) accepts PNG, JPEG, WebP, and sanitized SVG up to `2` MB. Raster files require valid magic bytes and a full image decode within pixel bounds. The strict `encoding/xml` SVG sanitizer rejects `DOCTYPE`, `ENTITY`, processing instructions, `<script>`, `<foreignObject>`, embedded media/animation tags, `on*` event attributes, non-`#id` links, and dangerous CSS (`url()`, `@import`, `expression()`, `-moz-binding`, escapes), and serializes clean `<svg xmlns="http://www.w3.org/2000/svg">` output with finite positive dimensions.
- **Object storage and tenant sync:** Clean bytes live in [`storage.Store`](../../backend/internal/storage/store.go) under `authority-logos/{geoid}/{id}{ext}`. Failed transactions and replaced, rejected, or removed records delete orphaned objects. Approving, uploading, or removing a logo updates `tenants.logo_url` in the same transaction when a customer Authority links that town. Activating or linking a town with an existing approved logo sets `tenants.logo_url` to `/api/v1/authorities/{slug}/logo?v={tag}`.
- **Endpoints:**
  - `POST /api/v1/research/authorities/{slug}/logo` (`research`-scoped API key, platform root only) validates source domains with `#425` rules, rejects customer Authorities with `409`, stores the logo as `proposed`, and audits `research.logo.propose`.
  - Console endpoints (`RequireSuperAdmin`) support `GET /admin/authorities/{slug}/logo`, direct `POST /admin/authorities/{slug}/logo`, `POST /admin/authorities/{slug}/logo/decision` (`approve`, `reject`, `remove`), `DELETE /admin/authorities/{slug}/logo`, and `GET /admin/authorities/{slug}/logos/{id}/file`.
  - Public endpoints `GET /api/v1/authorities/{slug}/logo` and `GET /api/v1/towns/{geoid}/logo` serve only `approved` logos (`404` for pending, rejected, or hidden unlinked towns) with `ETag`, `Cache-Control`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` on `image/svg+xml`.
