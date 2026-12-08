package tracker

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// FromGitHub (#334): an open issue becomes an item with its column, priority, areas, kind,
// verified mark, text, author and comments; a pull request is left out; a long text is cut
// with a note; an empty text gets a note.
func TestFromGitHub(t *testing.T) {
	at := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	body := "The map is blank."
	long := strings.Repeat("x", MaxText+10)
	pr := map[string]any{"url": "x"}
	issues := []GitHubIssue{
		{Number: 9, Title: "A pull request", PullRequest: &pr},
		{Number: 7, Title: "  Map is blank ", Body: &body, User: GitHubUser{Login: "petergene"}, CreatedAt: at,
			Labels: []GitHubLabel{{Name: "bug"}, {Name: "P1"}, {Name: "maps"}, {Name: "maps"}, {Name: "status: staging review"}, {Name: "enhancement"}}},
		{Number: 3, Title: "", Body: nil, User: GitHubUser{Login: "arel"}, CreatedAt: at},
		{Number: 5, Title: "Long", Body: &long, User: GitHubUser{Login: "arel"}, CreatedAt: at, Labels: []GitHubLabel{{Name: "status: in progress"}}},
		{Number: 11, Title: "Ready to build", User: GitHubUser{Login: "arel"}, CreatedAt: at, Labels: []GitHubLabel{{Name: "status: ready to build"}}},
		{Number: 13, Title: "Ready to promote", User: GitHubUser{Login: "arel"}, CreatedAt: at, Labels: []GitHubLabel{{Name: "status: ready to promote"}}},
		{Number: 15, Title: "Legacy verified", User: GitHubUser{Login: "arel"}, CreatedAt: at, Labels: []GitHubLabel{{Name: "status: in review"}, {Name: "verified"}}},
	}
	comments := map[int32][]GitHubComment{
		7: {
			{ID: 11, Body: "I see it too.", User: GitHubUser{Login: "arel"}, CreatedAt: at, UpdatedAt: at},
			{ID: 12, Body: "  ", User: GitHubUser{Login: "arel"}, CreatedAt: at, UpdatedAt: at},
			{ID: 13, Body: "Fixed.", User: GitHubUser{Login: "petergene"}, CreatedAt: at, UpdatedAt: at.Add(time.Hour)},
		},
	}
	f := FromGitHub("arelplane/harbormaster", issues, comments, at)
	if f.Format != ExportFormat || f.Version != ExportVersion || f.Instance.ID != "github:arelplane/harbormaster" {
		t.Fatalf("file: %+v", f)
	}
	if len(f.Items) != 6 || f.Items[0].Number != 3 || f.Items[1].Number != 5 || f.Items[2].Number != 7 {
		t.Fatalf("items: %+v", f.Items)
	}
	bug := f.Items[2]
	if bug.Key != "github:arelplane/harbormaster#7" || bug.Label != "GitHub issue 7" || bug.Kind != "bug" || bug.Title != "Map is blank" ||
		bug.Status != "staging_review" || bug.Priority == nil || *bug.Priority != "P1" || len(bug.Areas) != 1 || bug.Areas[0] != "maps" ||
		bug.Verified || bug.WhatHappened != "The map is blank." || bug.WhatItDoes != "" || bug.ReporterName != "petergene" ||
		bug.GithubIssueNumber == nil || *bug.GithubIssueNumber != 7 || !bug.CreatedAt.Equal(at) {
		t.Fatalf("the bug: %+v", bug)
	}
	if len(bug.Comments) != 2 || bug.Comments[0].Key != "github:arelplane/harbormaster/comment/11" || bug.Comments[0].EditedAt != nil ||
		bug.Comments[1].AuthorName != "petergene" || bug.Comments[1].EditedAt == nil {
		t.Fatalf("the comments: %+v", bug.Comments)
	}
	empty := f.Items[0]
	if empty.Kind != "feature" || empty.Status != "backlog" || empty.Title != "GitHub issue 3" || empty.WhatItDoes != "(The GitHub issue has no text.)" || empty.Priority != nil {
		t.Fatalf("the issue with no text: %+v", empty)
	}
	cutItem := f.Items[1]
	if cutItem.Status != "in_progress" || len([]rune(cutItem.WhatItDoes)) != MaxText || !strings.HasSuffix(cutItem.WhatItDoes, "(The text is longer on GitHub.)") {
		t.Fatalf("the long issue: %d characters, status %s", len([]rune(cutItem.WhatItDoes)), cutItem.Status)
	}
	if f.Items[3].Status != "ready" {
		t.Fatalf("issue 11 status = %q, want ready", f.Items[3].Status)
	}
	if f.Items[4].Status != "ready_to_promote" {
		t.Fatalf("issue 13 status = %q, want ready_to_promote", f.Items[4].Status)
	}
	if f.Items[5].Status != "ready_to_promote" || !f.Items[5].Verified {
		t.Fatalf("issue 15 legacy verified = %+v, want ready_to_promote + verified", f.Items[5])
	}
}

func TestNormalizeGitHubBody(t *testing.T) {
	if got := normalizeGitHubBody(nil); got != "" {
		t.Fatalf("nil body = %q, want empty", got)
	}
	ws := "  \r\n\t  "
	if got := normalizeGitHubBody(&ws); got != "" {
		t.Fatalf("whitespace body = %q, want empty", got)
	}
	crlf := "\n## What it does\r\n\r\nLine 1\rLine 2\r\n\n"
	if got := normalizeGitHubBody(&crlf); got != "## What it does\n\nLine 1\nLine 2" {
		t.Fatalf("normalized crlf body = %q", got)
	}
	long := strings.Repeat("a", MaxGitHubBody+25)
	gotLong := normalizeGitHubBody(&long)
	if len([]rune(gotLong)) != MaxGitHubBody || !strings.HasSuffix(gotLong, "(The text is longer on GitHub.)") {
		t.Fatalf("long body runes = %d, suffix = %v", len([]rune(gotLong)), strings.HasSuffix(gotLong, "(The text is longer on GitHub.)"))
	}
}

func TestFormatGitHubIssueLabels(t *testing.T) {
	p1 := "P1"
	for _, tc := range []struct {
		name   string
		status string
		want   string
	}{
		{name: "backlog", status: "backlog", want: "status: backlog"},
		{name: "refinement", status: "refinement", want: "status: refinement"},
		{name: "ready", status: "ready", want: "status: ready to build"},
		{name: "in_progress", status: "in_progress", want: "status: in progress"},
		{name: "staging_review", status: "staging_review", want: "status: staging review"},
		{name: "ready_to_promote", status: "ready_to_promote", want: "status: ready to promote"},
		{name: "done", status: "done", want: "status: done"},
		{name: "duplicate fallback", status: "duplicate", want: "status: backlog"},
		{name: "will_not_do fallback", status: "will_not_do", want: "status: backlog"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			it := Item{
				GetTrackerItemByNumberRow: gen.GetTrackerItemByNumberRow{
					Kind:     "feature",
					Status:   tc.status,
					Priority: &p1,
					Areas:    []string{"platform"},
				},
			}
			got := FormatGitHubIssueLabels(it)
			want := []string{tc.want, "enhancement", "P1", "platform"}
			if !slices.Equal(got, want) {
				t.Fatalf("FormatGitHubIssueLabels(%s) = %v, want %v", tc.status, got, want)
			}
		})
	}
}
