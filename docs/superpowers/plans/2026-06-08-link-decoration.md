# Per-path link decoration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every deep link preview with a page-specific title + description (e.g. `/account/vessels` → *"My vessels · Provincetown"*) instead of the generic per-host decoration.

**Architecture:** Extend `backend/internal/webui`'s SPA handler: a `routeMeta(path)` table (mirroring `App.tsx`'s routes) supplies a static per-path title + description; `renderHead` gains a `path` param and injects them (root + unknown paths keep today's per-host default). The per-municipality og:image is unchanged; og:url is corrected to the actual deep link. Pure string-replacement, no templating.

**Tech Stack:** Go (`net/http`, the existing `internal/webui` string-rewrite of the embedded `index.html`).

**Spec:** `docs/superpowers/specs/2026-06-08-link-decoration-design.md`.

---

## Context for the implementer

- Read the spec + the current `backend/internal/webui/embed.go` (the `Handler()` SPA-fallback + `renderHead` + the `defaultTitle`/`defaultDesc`/`defaultBase` consts) and `embed_test.go`.
- **Ordering is load-bearing** (spec §3): in `renderHead`, replace the **og:url anchor first** (`content="{defaultBase}/"` → `content="{origin}{path}"`), THEN the existing `defaultBase`→origin pass (now only rebases og:image), THEN title, THEN description. If the base pass runs first it consumes the og:url anchor and the path can't be injected.
- **`renderHead`'s signature changes** (adds `path string`) — the two EXISTING tests call it with 3 args and MUST be updated to pass a path (`"/"` to keep their current root/host assertions).
- Titles = each page's `usePageTitle` string verbatim; dynamic detail routes (`:id`/`:slug`) collapse to their list title (static, no DB lookup). Keep `html.EscapeString` on injected values (as today).
- Convention #1/#12/#17 (this is a code change; ships with tests; CLAUDE.md updated same change). Gate: `cd backend && go test ./internal/webui/ ./...` + `pnpm --filter web build` (no web change, sanity).

---

## File Structure

| File | Responsibility | Task |
|------|----------------|------|
| `backend/internal/webui/embed.go` (Modify) | `routeMeta` table + segment matcher; `renderHead(+path)`; `Handler` passes `r.URL.Path` | 1 |
| `backend/internal/webui/embed_test.go` (Modify) | update the 2 existing tests to the new signature; extend `sampleIndex`; add per-path/root/unknown/apex/matcher tests | 1 |
| `CLAUDE.md` (Modify) | convention #13 → per-path decoration | 2 |

---

## Task 1: Per-path decoration in `internal/webui`

**Files:** Modify `backend/internal/webui/embed.go`, `backend/internal/webui/embed_test.go`.

- [ ] **Step 1: Extend `sampleIndex` + write the failing tests** in `embed_test.go`. First broaden `sampleIndex` so all title/desc tags are present:

```go
const sampleIndex = `<title>HarborMaster — municipal harbor and mooring management</title>` +
	`<meta name="description" content="Find, apply for, and manage moorings and permits for your municipality." />` +
	`<meta property="og:title" content="HarborMaster — municipal harbor and mooring management" />` +
	`<meta property="og:description" content="Find, apply for, and manage moorings and permits for your municipality." />` +
	`<meta property="og:url" content="https://www.harbormaster.boats/" />` +
	`<meta property="og:image" content="https://www.harbormaster.boats/og-image.png" />` +
	`<meta name="twitter:title" content="HarborMaster — municipal harbor and mooring management" />` +
	`<meta name="twitter:description" content="Find, apply for, and manage moorings and permits for your municipality." />`
```

Update the TWO existing tests to the new 4-arg signature, passing `"/"` (root keeps the host default):
- `TestRenderHeadApex`: `renderHead([]byte(sampleIndex), "https://www.harbormaster.boats", "/", nil)` — assertions unchanged.
- `TestRenderHeadTenant`: `renderHead([]byte(sampleIndex), "https://provincetown.harbor.app", "/", tn)` — assertions unchanged (root → "Provincetown Harbor — moorings…").

Add the new tests:

```go
func TestRenderHeadPerPathTenant(t *testing.T) {
	tn := &tenancy.Tenant{Name: "Provincetown"}
	out := string(renderHead([]byte(sampleIndex), "https://provincetown.harbor.app", "/account/vessels", tn))
	if !strings.Contains(out, "My vessels · Provincetown") {
		t.Fatalf("per-path title missing: %s", out)
	}
	if !strings.Contains(out, "vessels on your Provincetown account") {
		t.Fatalf("per-path description missing: %s", out)
	}
	// og:url is the actual deep link...
	if !strings.Contains(out, `content="https://provincetown.harbor.app/account/vessels"`) {
		t.Fatalf("og:url not the deep link: %s", out)
	}
	// ...and og:image is STILL rebased to the tenant origin (the og:url change must not break it).
	if !strings.Contains(out, `content="https://provincetown.harbor.app/og-image.png"`) {
		t.Fatalf("og:image rebase broken: %s", out)
	}
	// the title appears in <title> + og:title + twitter:title (3 occurrences).
	if strings.Count(out, "My vessels · Provincetown") < 3 {
		t.Fatalf("title not applied to all tags: %s", out)
	}
}

func TestRenderHeadDynamicAndTrailingSlash(t *testing.T) {
	tn := &tenancy.Tenant{Name: "Provincetown"}
	// dynamic route: slug NOT resolved → static "Apply for a permit".
	out := string(renderHead([]byte(sampleIndex), "https://provincetown.harbor.app", "/apply/kayak-racks", tn))
	if !strings.Contains(out, "Apply for a permit · Provincetown") {
		t.Fatalf("dynamic route title: %s", out)
	}
	// trailing slash decorates the same as the bare path.
	out2 := string(renderHead([]byte(sampleIndex), "https://provincetown.harbor.app", "/account/vessels/", tn))
	if !strings.Contains(out2, "My vessels · Provincetown") {
		t.Fatalf("trailing slash not trimmed: %s", out2)
	}
}

func TestRenderHeadUnknownAndApexPath(t *testing.T) {
	tn := &tenancy.Tenant{Name: "Provincetown"}
	// unknown path on a tenant host → host default (marketing title).
	out := string(renderHead([]byte(sampleIndex), "https://provincetown.harbor.app", "/nope", tn))
	if !strings.Contains(out, "Provincetown Harbor — moorings") {
		t.Fatalf("unknown path should fall back to host default: %s", out)
	}
	// per-path on the APEX (no tenant) → "· HarborMaster".
	apex := string(renderHead([]byte(sampleIndex), "https://www.harbormaster.boats", "/account/vessels", nil))
	if !strings.Contains(apex, "My vessels · HarborMaster") {
		t.Fatalf("apex per-path title: %s", apex)
	}
}

func TestRouteMetaMatcher(t *testing.T) {
	cases := []struct {
		path  string
		title string
		ok    bool
	}{
		{"/admin/users", "Users", true},
		{"/admin/users/abc-123", "Users", true},
		{"/admin/users/abc/extra", "", false}, // too many segments
		{"/account/vessels", "My vessels", true},
		{"/", "", false},     // root excluded
		{"/nope", "", false}, // unknown
	}
	for _, c := range cases {
		title, _, ok := routeMeta(c.path)
		if ok != c.ok || title != c.title {
			t.Fatalf("routeMeta(%q) = (%q, %v), want (%q, %v)", c.path, title, ok, c.title, c.ok)
		}
	}
}
```

- [ ] **Step 2: Run** — `cd /Users/arelenglish/Developer/harbor_master/backend && go test ./internal/webui/ 2>&1 | tail` → FAIL (compile error: `renderHead` takes 3 args / `routeMeta` undefined).

- [ ] **Step 3: Implement in `embed.go`.** Add the route table + matcher + `routeMeta`, and rewrite `renderHead`; update `Handler` to pass `r.URL.Path`.

```go
// route is one entry in the per-path link-preview table. pattern is the URL split on
// "/"; a ":param" segment matches any non-empty segment. desc uses {M} = municipality
// (tenant host) / "HarborMaster" (apex).
type route struct {
	pattern     []string
	title, desc string
}

// routeTable mirrors web/src/App.tsx's <Route> list (KEEP IN SYNC when routes change).
// title = the page's usePageTitle string; dynamic detail routes (:id/:slug) collapse to
// their list title. The root "/" is intentionally absent (keeps the marketing title).
var routeTable = []route{
	{[]string{"apply"}, "Apply for a permit", "Apply for a mooring or permit in {M}."},
	{[]string{"apply", ":slug"}, "Apply for a permit", "Apply for a mooring or permit in {M}."},
	{[]string{"login"}, "Sign in", "Sign in to your {M} harbor account."},
	{[]string{"register"}, "Create account", "Create a {M} harbor account."},
	{[]string{"set-password"}, "Set your password", "Set your {M} harbor account password."},
	{[]string{"reset"}, "Reset password", "Reset your {M} harbor account password."},
	{[]string{"verify-email"}, "Verify email", "Verify your {M} harbor account email."},
	{[]string{"applications"}, "My permits & applications", "Your moorings, permits, and applications in {M}."},
	{[]string{"account", "vessels"}, "My vessels", "Add and manage the vessels on your {M} account."},
	{[]string{"admin", "users"}, "Users", "Harbor administration — {M}."},
	{[]string{"admin", "users", ":id"}, "Users", "Harbor administration — {M}."},
	{[]string{"admin", "vessels"}, "All vessels", "Harbor administration — {M}."},
	{[]string{"admin", "harbor"}, "Manage harbor", "Harbor administration — {M}."},
	{[]string{"admin", "permit-types"}, "Permit types", "Harbor administration — {M}."},
	{[]string{"admin", "permit-types", ":slug"}, "Permit types", "Harbor administration — {M}."},
	{[]string{"admin", "applications"}, "Review applications", "Harbor administration — {M}."},
	{[]string{"admin", "applications", ":id"}, "Review applications", "Harbor administration — {M}."},
	{[]string{"admin", "municipalities"}, "Municipalities", "HarborMaster platform administration."},
	{[]string{"admin", "municipalities", ":slug"}, "Municipalities", "HarborMaster platform administration."},
}

// routeMeta returns the per-path title + description template for a known route, or
// ok=false for the root / an unknown path (which keep the per-host default decoration).
func routeMeta(path string) (title, desc string, ok bool) {
	if path != "/" {
		path = strings.TrimSuffix(path, "/")
	}
	segs := strings.Split(strings.TrimPrefix(path, "/"), "/")
	for _, rt := range routeTable {
		if segMatch(rt.pattern, segs) {
			return rt.title, rt.desc, true
		}
	}
	return "", "", false
}

func segMatch(pattern, segs []string) bool {
	if len(pattern) != len(segs) {
		return false
	}
	for i, ps := range pattern {
		if strings.HasPrefix(ps, ":") {
			if segs[i] == "" {
				return false
			}
			continue
		}
		if ps != segs[i] {
			return false
		}
	}
	return true
}
```

Rewrite `renderHead` (new `path` param + the ordered replacements):

```go
// renderHead rewrites the embedded index.html head for this request: og:url → the actual
// deep link, og:image/base → this origin, and the title + description → page-specific
// (known route) or the per-host municipality default (root / unknown path).
func renderHead(index []byte, origin, path string, tenant *tenancy.Tenant) []byte {
	// 1. og:url → the actual deep link. MUST precede the base→origin pass (which would
	//    otherwise consume this anchor and leave og:url at the bare origin). `path` already
	//    has a leading slash, so it's origin+path (origin has no trailing slash).
	out := bytes.ReplaceAll(index,
		[]byte(`content="`+defaultBase+`/"`),
		[]byte(`content="`+origin+path+`"`))
	// 2. base → origin (now only rebases og:image).
	out = bytes.ReplaceAll(out, []byte(defaultBase), []byte(origin))
	// 3+4. title + description.
	brand := "HarborMaster"
	if tenant != nil && tenant.Name != "" {
		brand = tenant.Name
	}
	if title, descTpl, ok := routeMeta(path); ok {
		fullTitle := html.EscapeString(title + " · " + brand)
		fullDesc := html.EscapeString(strings.ReplaceAll(descTpl, "{M}", brand))
		out = bytes.ReplaceAll(out, []byte(defaultTitle), []byte(fullTitle))
		out = bytes.ReplaceAll(out, []byte(defaultDesc), []byte(fullDesc))
	} else if tenant != nil && tenant.Name != "" {
		// Root / unknown on a tenant host: the existing marketing decoration.
		title := html.EscapeString(tenant.Name + " Harbor — moorings & permits")
		desc := html.EscapeString("Find, apply for, and manage moorings and permits in " + tenant.Name + ".")
		out = bytes.ReplaceAll(out, []byte(defaultTitle), []byte(title))
		out = bytes.ReplaceAll(out, []byte(defaultDesc), []byte(desc))
	}
	// Root / unknown on the apex: leave the index.html defaults (marketing).
	return out
}
```

Update the `Handler` SPA-fallback call site:

```go
		_, _ = w.Write(renderHead(index, requestOrigin(r), r.URL.Path, tenant))
```

- [ ] **Step 4: Run** — `cd backend && go test ./internal/webui/ -timeout 120s` → PASS (all tests, incl. the og:image-still-rebased + the all-three-tags + matcher cases). Then `go build ./...` + `go vet ./internal/webui/`.

- [ ] **Step 5: Full sanity** — `cd backend && go test ./... -timeout 300s` (nothing else touches webui, but confirm green) + `cd /Users/arelenglish/Developer/harbor_master && pnpm --filter web build` (no web change; sanity).

- [ ] **Step 6: Commit**

```bash
git add backend/internal/webui/embed.go backend/internal/webui/embed_test.go
git commit -m "feat(webui): per-path link decoration (page-specific title/description per route)"
```

---

## Task 2: CLAUDE.md convention #13

**Files:** Modify `CLAUDE.md`.

- [ ] **Step 1:** Update **convention #13** (the "Link-preview decoration" portion): note it's now **per path** — the Go SPA handler (`internal/webui`) maps `r.URL.Path` to a page title + description via a `routeMeta` table mirroring `App.tsx`'s routes (titles = the pages' `usePageTitle` strings; dynamic `:id`/`:slug` detail routes collapse to their list title), so every deep link previews where it leads (*"My vessels · Provincetown"*); the **root** keeps the per-host marketing title; unknown paths fall back to it; the apex uses `· HarborMaster`; og:url is the actual deep link; the per-municipality og:image is unchanged. Add a maintenance note: **when web routes are added/renamed, update `internal/webui`'s `routeTable`** (kept in sync with `App.tsx` + `usePageTitle`). Keep the existing per-host/og-image sentences (still true).

- [ ] **Step 2:** Re-read the edited convention for accuracy (paths real). `cd backend && go build ./...` (no-op).

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: convention #13 — per-path link decoration"
```

---

## Final verification

- [ ] `cd backend && go test ./internal/webui/ ./... -timeout 300s` — green.
- [ ] `pnpm --filter web build` — green (sanity).
- [ ] Manual smoke (post-deploy): paste `https://provincetown.harbormaster.boats/account/vessels` into a link-unfurler (or `curl -s https://provincetown.harbormaster.boats/account/vessels | grep -E 'og:title|og:url'`) → title "My vessels · Provincetown", og:url the deep link; the root `/` still previews "Provincetown Harbor — moorings & permits".

Then: @superpowers:finishing-a-development-branch (merge to master → push → Railway auto-deploys → verify on the **harbormaster.boats** custom domains).
