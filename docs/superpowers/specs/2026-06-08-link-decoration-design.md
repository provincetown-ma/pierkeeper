# Per-path link decoration — design

**Date:** 2026-06-08
**Status:** Design (approved to write spec)
**Builds on:** the per-host SPA link decoration in `backend/internal/webui` (convention #13 — `renderHead`
string-rewrites the embedded `index.html`'s `<title>`/OG/Twitter meta per host; `ogimage.go` generates a
per-municipality og:image). This extends that from **per-host** to **per-path**.

## 1. Summary

Today every deep link on a tenant host previews with the same generic decoration —
*"{Municipality} Harbor — moorings & permits"* — regardless of path, so pasting
`https://provincetown.harbormaster.boats/account/vessels` into iMessage/Slack gives no hint it's the
vessels page. This adds **per-path** decoration: the Go SPA handler maps the request path to a
page-specific title + description and injects them into the served HTML's `<title>` + Open Graph +
Twitter meta — so a pasted deep link clearly shows where it leads (*"My vessels · Provincetown"*).
**Static per-route titles** (no DB lookups); the per-municipality og:image is unchanged.

## 2. Locked decisions (with the user)

1. **All known app routes** get per-path decoration (public, boater, admin, super-admin).
2. **Static per-route titles** (v1) — each route pattern maps to a fixed title/description; dynamic
   segments (`:slug`/`:id`) are NOT resolved to entity names (no DB query in the link handler).
   Entity-name resolution (e.g. `/apply/kayak-racks` → "Apply for Kayak racks") is a future enhancement.
3. **Title format follows the client `usePageTitle`** — `"{pageTitle} · {Municipality}"` on a tenant
   host, `"{pageTitle} · HarborMaster"` on the apex. Each `pageTitle` is the matching page's
   `usePageTitle("…")` string **verbatim** (so the auth pages use "Create account" / "Reset password" /
   "Verify email", NOT "Create an account" etc.). **Dynamic detail routes intentionally collapse to
   their list title** (`/admin/users/:id` → "Users", `/admin/applications/:id` → "Review applications",
   `/admin/municipalities/:slug` → "Municipalities", `/apply/:slug` → "Apply for a permit") rather than
   the page's own per-entity `usePageTitle` — static, no DB lookup. The **root `/`** keeps today's
   marketing title (*"{Municipality} Harbor — moorings & permits"*). An **unknown path** falls back to
   that host default (current behavior).
4. **og:image stays per-municipality** (`ogimage.go` untouched). **og:url** is corrected to the actual
   deep link (origin + path), not just the base.
5. **Source of truth is a Go route table** in `internal/webui`, kept in sync (by convention + a comment)
   with `web/src/App.tsx`'s `<Route>` list and the pages' `usePageTitle` strings.

## 3. Mechanism

In `backend/internal/webui/embed.go`:

- A **`routeMeta(path string) (title, desc string, ok bool)`** lookup backed by an ordered table of
  `{pattern, title, desc}` entries mirroring `App.tsx`'s routes. Matching is **segment-based**: first
  **trim a trailing slash** (`strings.TrimSuffix(path, "/")`, except the root itself) so
  `/account/vessels/` matches `/account/vessels`; then split the path and each pattern on `/`; a
  pattern matches iff it has the same segment count and each segment is either a literal equal or a
  `:param` placeholder (matches any **non-empty** segment). First match wins; the **root `/`** is
  intentionally NOT in the table (so it keeps the host-default title). `ok=false` → unknown path →
  host-default fallback.
- The SPA fallback in `Handler()` (the branch that serves `index.html`) calls `routeMeta(r.URL.Path)`
  and passes the resolved (title, desc) — or empty for root/unknown — into `renderHead`.
- **`renderHead` gains the path-title/desc + the request path.** It runs replacements in this
  **exact order** (the ordering is load-bearing — see og:url below):
  1. **og:url first** — replace the full anchor `content="https://www.harbormaster.boats/"` (the only
     occurrence of `{defaultBase}/"`) with `content="{origin}{path}"`. `path` already includes the
     leading slash (`r.URL.Path` = `/account/vessels`), so it's `origin+path`, not `origin+"/"+path`.
     This MUST run **before** the generic `defaultBase`→origin pass; otherwise the og:url anchor is
     already rebased to `{origin}/` and the path can't be injected.
  2. **`defaultBase`→origin** (the existing `ReplaceAll`) — now only rebases og:image
     (`{base}/og-image.png` → `{origin}/og-image.png`); og:url is already done.
  3. **title** — replace `defaultTitle` with `html.EscapeString(routeTitle + " · " + brandName)` where
     `brandName` = the tenant name (tenant host) or `"HarborMaster"` (apex). One `ReplaceAll` of
     `defaultTitle` hits `<title>`+`og:title`+`twitter:title` (all share the string, as today). Keep
     the `html.EscapeString` on the injected value (as the current code does for the tenant name).
  4. **description** — replace `defaultDesc` with `html.EscapeString(routeDesc)` (`{Municipality}`
     substituted, or "HarborMaster"/neutral on apex). Hits `description`+`og:description`+
     `twitter:description`.
  - When `routeMeta` returns `ok=false` (root or unknown), skip steps 3–4's path titles and fall
    through to **today's per-host logic unchanged** (the `"{Name} Harbor — moorings & permits"` title
    for a tenant; the raw default on apex). (og:url step 1 + base step 2 still run.)
  - No injected title/desc contains `defaultBase`/`defaultDesc`/`defaultTitle`, so the ordered
    `ReplaceAll`s never re-hit an already-injected value (verified against the §4 table — titles are
    short phrases, no URLs/sentences).
- The string-replacement model is preserved (no templating); only the *values* now vary by path.

## 4. The route table (static titles + descriptions)

Mirrors `web/src/App.tsx`. `{M}` = municipality name (tenant host) / "HarborMaster" (apex). Titles
match each page's `usePageTitle` where one exists.

| Pattern | Title | Description |
|---|---|---|
| `/` (not in table) | *host default* | *host default* — "{M} Harbor — moorings & permits" |
| `/apply`, `/apply/:slug` | Apply for a permit | Apply for a mooring or permit in {M}. |
| `/login` | Sign in | Sign in to your {M} harbor account. |
| `/register` | Create account | Create a {M} harbor account. |
| `/set-password` | Set your password | Set your {M} harbor account password. |
| `/reset` | Reset password | Reset your {M} harbor account password. |
| `/verify-email` | Verify email | Verify your {M} harbor account email. |
| `/applications` | My permits & applications | Your moorings, permits, and applications in {M}. |
| `/account/vessels` | My vessels | Add and manage the vessels on your {M} account. |
| `/admin/users`, `/admin/users/:id` | Users | Harbor administration — {M}. |
| `/admin/vessels` | All vessels | Harbor administration — {M}. |
| `/admin/harbor` | Manage harbor | Harbor administration — {M}. |
| `/admin/permit-types`, `/admin/permit-types/:slug` | Permit types | Harbor administration — {M}. |
| `/admin/applications`, `/admin/applications/:id` | Review applications | Harbor administration — {M}. |
| `/admin/municipalities`, `/admin/municipalities/:slug` | Municipalities | HarborMaster platform administration. |

(Admin pages share a generic "Harbor administration — {M}." description — clear but not advertising
internals. The super-admin `/admin/municipalities*` pages are apex-only, so {M} = HarborMaster there.)

## 5. Source of truth & drift

The Go `routeMeta` table is the authoritative server-side map. To keep it from drifting from the
client routes/titles: a header comment points at `web/src/App.tsx` (the route list) and notes that a
page's title should match its `usePageTitle("…")`. A test (below) asserts the representative routes
decorate and that an unknown path falls back — so an obviously-broken table is caught. (A generated
shared map is YAGNI for ~18 stable routes.)

## 6. Testing (convention #17)

Extend `backend/internal/webui/embed_test.go` (mirrors the existing `TestRenderHead*` string-assert
style — no server boot needed). **First extend the test's `sampleIndex` const** to also include the
plain `<meta name="description">`, `twitter:title`, and `twitter:description` tags (it currently has
`<title>`/`og:title`/`og:description`/`og:url`/`og:image`) so the assertions prove ALL title/desc tags
get the path values — not just the og ones.
- **Per-path, tenant host:** `renderHead(sampleIndex, "https://provincetown.harbor.app", "/account/vessels", tenant)`
  → `<title>`/`og:title`/`twitter:title` all contain `"My vessels · Provincetown"`, the description tags
  contain the vessels copy, og:url = `…/account/vessels` (the deep link), AND og:image is still rebased
  to `https://provincetown.harbor.app/og-image.png` (the og:url change must NOT break the image rebase).
- **Trailing slash:** `/account/vessels/` decorates the same as `/account/vessels` (matcher trims it).
- **A dynamic route:** `/apply/kayak-racks` → `"Apply for a permit · Provincetown"` (slug NOT resolved).
- **Admin route:** `/admin/vessels` → `"All vessels · Provincetown"`.
- **Root unchanged:** `/` → still `"Provincetown Harbor — moorings & permits"` (host default).
- **Unknown path:** `/nope` → host default (no crash, no bogus title).
- **Apex:** `/account/vessels` with `tenant=nil` → `"My vessels · HarborMaster"`; `/` apex → the raw
  default marketing title.
- **`routeMeta` unit test:** the segment matcher resolves `:param` routes (e.g. `/admin/users/abc` →
  Users; `/admin/users` → Users; `/admin/users/abc/extra` → not matched) and is order-independent by
  segment count.
- Gate: `cd backend && go test ./internal/webui/ ./...` + the web build (no web change, but run it).

## 7. CLAUDE.md

Update **convention #13**: link-preview decoration is now **per path** — the Go SPA handler
(`internal/webui`) maps the request path to a page title + description (a `routeMeta` table mirroring
`App.tsx`), so every deep link previews with where it leads (*"My vessels · Provincetown"*), not just
the per-host default; the root keeps the marketing title; the per-municipality og:image is unchanged;
og:url reflects the actual link. Note the route table must be updated when web routes are
added/renamed (kept in sync with `App.tsx` + the pages' `usePageTitle`).

## 8. Out of scope / future

- **Entity-name resolution** for dynamic routes (DB lookup so `/apply/{slug}` reads the permit-type
  name, `/admin/applications/{id}` the applicant) — a future enhancement; v1 is static.
- **Per-path og:image** (a different card per page) — keep the per-municipality image.
- A generated/shared client↔server route-title map — YAGNI for the current route count.

## 9. Definition of done

Pasting any known deep link on a tenant host previews with a page-specific title + description
(*"My vessels · Provincetown"*, *"Apply for a permit · Provincetown"*, …), the root keeps the
marketing title, unknown paths fall back to the host default, the apex uses `· HarborMaster`, og:url
reflects the actual link, and the per-municipality og:image is unchanged. The `routeMeta` table mirrors
`App.tsx`; `embed_test.go` covers per-path/root/unknown/apex + the matcher; the gate passes; CLAUDE.md
convention #13 documents per-path decoration.
