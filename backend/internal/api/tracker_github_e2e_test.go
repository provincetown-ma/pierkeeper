package api_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

type fakeGitHubClient struct {
	repo      string
	issues    []tracker.GitHubIssue
	prs       []tracker.GitHubPullRequest
	labelErr  error
	labelOps  []string
}

func (f *fakeGitHubClient) Repo() string { return f.repo }
func (f *fakeGitHubClient) ListIssues(_ context.Context) ([]tracker.GitHubIssue, error) {
	return f.issues, nil
}
func (f *fakeGitHubClient) ListPullRequests(_ context.Context) ([]tracker.GitHubPullRequest, error) {
	return f.prs, nil
}
func (f *fakeGitHubClient) ReplaceStatusLabel(_ context.Context, issueNumber int32, oldLabel, newLabel string) error {
	f.labelOps = append(f.labelOps, fmt.Sprintf("%d:%s->%s", issueNumber, oldLabel, newLabel))
	return f.labelErr
}

func signGitHubPayload(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func TestTrackerGitHubMirrorE2E(t *testing.T) {
	e := setupMapAPI(t)
	ctx := context.Background()
	hash, err := auth.Hash("superadminpw12")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.superPool.Exec(ctx, `INSERT INTO identities (email,password_hash,email_verified_at,display_name,is_platform_admin,status)
		VALUES ('ops@harbor.app',$1,now(),'Olive Ops',true,'active')`, hash); err != nil {
		t.Fatal(err)
	}

	// Unconfigured webhook returns 503.
	if resp, err := http.Post("http://"+e.addr+"/api/v1/webhooks/github", "application/json", bytes.NewReader([]byte(`{}`))); err != nil {
		t.Fatal(err)
	} else {
		resp.Body.Close()
		if resp.StatusCode != 503 {
			t.Fatalf("unconfigured webhook: %d, want 503", resp.StatusCode)
		}
	}

	ops := e.anon(t, "")
	if r := ops.post("/api/v1/auth/login", obj("email", "ops@harbor.app", "password", "superadminpw12")); r.StatusCode != 200 {
		t.Fatalf("super login: %d", r.StatusCode)
	}
	boss := e.anon(t, "ptown")
	if r := boss.post("/api/v1/auth/login", obj("email", e.adminEmail, "password", e.adminPass)); r.StatusCode != 200 {
		t.Fatalf("town admin login: %d", r.StatusCode)
	}

	// Town admin cannot reach GitHub mirror routes.
	if r := boss.get("/api/v1/admin/tracker/github/status"); r.StatusCode != 403 {
		t.Fatalf("town admin status: %d, want 403", r.StatusCode)
	}
	if r := boss.post("/api/v1/admin/tracker/github/sync", obj()); r.StatusCode != 403 {
		t.Fatalf("town admin sync: %d, want 403", r.StatusCode)
	}

	// Before configuration, sync returns 503.
	if r := ops.post("/api/v1/admin/tracker/github/sync", obj()); r.StatusCode != 503 {
		t.Fatalf("unconfigured sync: %d, want 503", r.StatusCode)
	}

	// Seed a local idea and a prior #334 imported issue (#353 must upgrade #334 without duplicates).
	var localIdea trackerItemJSON
	decodeStatus(t, ops.post("/api/v1/admin/tracker/items", obj("kind", "feature", "title", "Local idea", "whatItDoes", "Ideas stay local.")), 201, &localIdea)
	decodeStatus(t, ops.post("/api/v1/admin/tracker/import", obj(
		"format", "pierkeeper-tracker", "version", 1,
		"instance", obj("id", "github:arelplane/harbormaster", "name", "GitHub"),
		"exportedAt", "2026-12-01T00:00:00Z",
		"items", []any{obj(
			"key", "github:arelplane/harbormaster#353", "number", 353, "kind", "feature", "title", "Old title",
			"whatItDoes", "Old body", "status", "backlog", "areas", []string{"platform"}, "verified", false,
			"partlyBuilt", false, "reporterName", "petergene", "githubIssueNumber", 353, "createdAt", "2026-12-01T00:00:00Z",
			"links", []any{}, "comments", []any{},
		)},
	)), 200, &map[string]any{})

	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	fakeGH := &fakeGitHubClient{
		repo: "arelplane/harbormaster",
		issues: []tracker.GitHubIssue{
			{
				Number: 353, Title: "Tracker mirror", State: "open",
				User:      tracker.GitHubUser{Login: "petergene"},
				Assignees: []tracker.GitHubUser{{Login: "petergene"}},
				Labels:    []tracker.GitHubLabel{{Name: "P1"}, {Name: "platform"}, {Name: "status: ready"}},
				HTMLURL:   "https://github.com/arelplane/harbormaster/issues/353",
				CreatedAt: now, UpdatedAt: now,
			},
			{
				Number: 340, Title: "Closed fix", State: "closed",
				User:      tracker.GitHubUser{Login: "arel"},
				Labels:    []tracker.GitHubLabel{{Name: "bug"}, {Name: "status: done"}},
				HTMLURL:   "https://github.com/arelplane/harbormaster/issues/340",
				CreatedAt: now, UpdatedAt: now, ClosedAt: &now,
			},
		},
		prs: []tracker.GitHubPullRequest{
			{
				Number: 410, Title: "Implement #353", State: "open",
				User:    tracker.GitHubUser{Login: "petergene"},
				HTMLURL: "https://github.com/arelplane/harbormaster/pull/410",
				Head:    tracker.GitHubRef{Ref: "feat/353"}, Base: tracker.GitHubRef{Ref: "staging"},
				CreatedAt: now, UpdatedAt: now,
			},
			{
				Number: 411, Title: "Release to master", State: "open",
				Body:    strPtr("Includes #353 and #340."),
				User:    tracker.GitHubUser{Login: "arel"},
				HTMLURL: "https://github.com/arelplane/harbormaster/pull/411",
				Head:    tracker.GitHubRef{Ref: "staging"}, Base: tracker.GitHubRef{Ref: "master"},
				CreatedAt: now, UpdatedAt: now,
			},
		},
	}
	e.tracker.SetGitHub(fakeGH)
	e.srv.SetGitHubWebhookSecret("gh-webhook-secret")

	// Status reports configured before first sync, then sync loads issues & PRs.
	var syncRes struct {
		IssuesAdded, IssuesUpdated, PRsSynced int
	}
	decodeStatus(t, ops.post("/api/v1/admin/tracker/github/sync", obj()), 200, &syncRes)
	if syncRes.IssuesAdded != 1 || syncRes.IssuesUpdated != 1 || syncRes.PRsSynced != 2 {
		t.Fatalf("syncRes = %+v, want added=1 updated=1 prs=2", syncRes)
	}

	// Source filtering: open by default, github vs other.
	type summaryOut struct {
		Number            int      `json:"number"`
		Title             string   `json:"title"`
		Source            string   `json:"source"`
		Status            string   `json:"status"`
		GithubIssueNumber *int     `json:"githubIssueNumber"`
		GithubState       *string  `json:"githubState"`
		Assignees         []string `json:"assignees"`
		PullRequests      []struct {
			Number  int    `json:"number"`
			BaseRef string `json:"baseRef"`
			State   string `json:"state"`
		} `json:"pullRequests"`
	}
	var openGH []summaryOut
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items?status=open&source=github"), 200, &openGH)
	if len(openGH) != 1 || *openGH[0].GithubIssueNumber != 353 || len(openGH[0].PullRequests) != 2 || len(openGH[0].Assignees) != 1 {
		t.Fatalf("open github items = %+v", openGH)
	}
	var otherItems []summaryOut
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items?source=other"), 200, &otherItems)
	if len(otherItems) != 1 || otherItems[0].Number != localIdea.Number {
		t.Fatalf("other items = %+v", otherItems)
	}
	var closedItems []summaryOut
	decodeStatus(t, ops.get("/api/v1/admin/tracker/items?status=closed"), 200, &closedItems)
	if len(closedItems) != 1 || *closedItems[0].GithubIssueNumber != 340 {
		t.Fatalf("closed items = %+v", closedItems)
	}

	// Open PRs grouped/filtered by target branch.
	var masterPRs []struct {
		Number  int    `json:"number"`
		HeadRef string `json:"headRef"`
		BaseRef string `json:"baseRef"`
	}
	decodeStatus(t, ops.get("/api/v1/admin/tracker/github/pull-requests?state=open&base=master"), 200, &masterPRs)
	if len(masterPRs) != 1 || masterPRs[0].Number != 411 || masterPRs[0].HeadRef != "staging" {
		t.Fatalf("master PRs = %+v", masterPRs)
	}

	// Moving a GitHub item's column updates the GitHub label; GitHub failure leaves DB untouched.
	ghTrackerNum := openGH[0].Number
	fakeGH.labelErr = errors.New("github unavailable")
	if r := ops.put(fmt.Sprintf("/api/v1/admin/tracker/items/%d/column", ghTrackerNum), obj("status", "in_progress")); r.StatusCode != 502 {
		t.Fatalf("column move on github failure: %d, want 502", r.StatusCode)
	}
	var checkAfterFail summaryOut
	decodeStatus(t, ops.get(fmt.Sprintf("/api/v1/admin/tracker/items/%d", ghTrackerNum)), 200, &checkAfterFail)
	if checkAfterFail.Status != "ready" {
		t.Fatalf("status mutated despite GitHub failure: %q", checkAfterFail.Status)
	}

	fakeGH.labelErr = nil
	decodeStatus(t, ops.put(fmt.Sprintf("/api/v1/admin/tracker/items/%d/column", ghTrackerNum), obj("status", "in_progress")), 200, &checkAfterFail)
	if checkAfterFail.Status != "in_progress" {
		t.Fatalf("status after move = %q, want in_progress", checkAfterFail.Status)
	}
	if len(fakeGH.labelOps) < 2 || fakeGH.labelOps[len(fakeGH.labelOps)-1] != "353:status: ready->status: in progress" {
		t.Fatalf("labelOps = %v", fakeGH.labelOps)
	}

	// Body edits are refused on GitHub items.
	if r := ops.put(fmt.Sprintf("/api/v1/admin/tracker/items/%d", ghTrackerNum), obj(
		"kind", "feature", "title", "Edited locally", "whatItDoes", "nope", "status", "ready",
		"areas", []string{}, "verified", false, "partlyBuilt", false,
	)); r.StatusCode != 400 {
		t.Fatalf("body edit on github item: %d, want 400", r.StatusCode)
	}

	// Webhook verifies signature and updates issues + PRs.
	postHook := func(event string, body []byte, sig string) int {
		req, err := http.NewRequest(http.MethodPost, "http://"+e.addr+"/api/v1/webhooks/github", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-GitHub-Event", event)
		if sig != "" {
			req.Header.Set("X-Hub-Signature-256", sig)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if code := postHook("ping", []byte(`{}`), "sha256=deadbeef"); code != 401 {
		t.Fatalf("bad webhook signature: %d, want 401", code)
	}
	issueHook := []byte(`{"action":"labeled","repository":{"full_name":"arelplane/harbormaster"},"issue":{"number":353,"title":"Tracker mirror","state":"open","user":{"login":"petergene"},"assignees":[{"login":"petergene"},{"login":"arel"}],"labels":[{"name":"P1"},{"name":"platform"},{"name":"status: in review"}],"html_url":"https://github.com/arelplane/harbormaster/issues/353","created_at":"2026-12-07T12:00:00Z","updated_at":"2026-12-07T13:00:00Z"}}`)
	if code := postHook("issues", issueHook, signGitHubPayload("gh-webhook-secret", issueHook)); code != 200 {
		t.Fatalf("issues webhook: %d, want 200", code)
	}
	decodeStatus(t, ops.get(fmt.Sprintf("/api/v1/admin/tracker/items/%d", ghTrackerNum)), 200, &checkAfterFail)
	if checkAfterFail.Status != "in_review" || len(checkAfterFail.Assignees) != 2 {
		t.Fatalf("after webhook: %+v", checkAfterFail)
	}

	prHook := []byte(`{"action":"closed","repository":{"full_name":"arelplane/harbormaster"},"pull_request":{"number":410,"title":"Implement #353","state":"closed","draft":false,"user":{"login":"petergene"},"html_url":"https://github.com/arelplane/harbormaster/pull/410","head":{"ref":"feat/353"},"base":{"ref":"staging"},"created_at":"2026-12-07T12:00:00Z","updated_at":"2026-12-07T13:10:00Z","merged_at":"2026-12-07T13:10:00Z","closed_at":"2026-12-07T13:10:00Z"}}`)
	if code := postHook("pull_request", prHook, signGitHubPayload("gh-webhook-secret", prHook)); code != 200 {
		t.Fatalf("pr webhook: %d, want 200", code)
	}
	var stillOpenPRs []struct{ Number int }
	decodeStatus(t, ops.get("/api/v1/admin/tracker/github/pull-requests?state=open"), 200, &stillOpenPRs)
	if len(stillOpenPRs) != 1 || stillOpenPRs[0].Number != 411 {
		t.Fatalf("open PRs after merge = %+v, want only #411", stillOpenPRs)
	}
}

func strPtr(s string) *string { return &s }
