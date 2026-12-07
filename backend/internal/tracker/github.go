package tracker

// The import of the GitHub issues (#334): the command github-to-tracker reads the open issues
// of a repository with `gh` and writes a tracker import file (#333). A super user imports the
// file on the tracker page. The server needs no GitHub credentials.

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

// GitHubIssue is the part of a GitHub issue that the import and the mirror read (the REST API).
type GitHubIssue struct {
	Number      int32           `json:"number"`
	Title       string          `json:"title"`
	Body        *string         `json:"body"`
	State       string          `json:"state"`
	User        GitHubUser      `json:"user"`
	Assignees   []GitHubUser    `json:"assignees"`
	Labels      []GitHubLabel   `json:"labels"`
	HTMLURL     string          `json:"html_url"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
	ClosedAt    *time.Time      `json:"closed_at"`
	PullRequest *map[string]any `json:"pull_request,omitempty"`
}

// GitHubUser is the author of an issue or a comment.
type GitHubUser struct {
	Login string `json:"login"`
}

// GitHubLabel is one label of an issue.
type GitHubLabel struct {
	Name string `json:"name"`
}

// GitHubComment is one comment of an issue.
type GitHubComment struct {
	ID        int64      `json:"id"`
	Body      string     `json:"body"`
	User      GitHubUser `json:"user"`
	CreatedAt time.Time  `json:"created_at"`
	UpdatedAt time.Time  `json:"updated_at"`
}

// githubColumns gives the status of each column label of the board.
var githubColumns = map[string]string{
	"status: backlog": "backlog", "status: refinement": "refinement", "status: ready": "ready",
	"status: in progress": "in_progress", "status: in review": "in_review", "status: done": "done",
}

// GitHubItemKey is the key of the item of a GitHub issue in an import file.
func GitHubItemKey(repo string, number int32) string {
	return fmt.Sprintf("github:%s#%d", repo, number)
}

// FromGitHub makes an import file from the open issues of repo ("owner/name") and their
// comments (by issue number). It leaves out the pull requests. The column comes from the
// "status: <column>" label (backlog when there is none), the priority from P1, P2 or P3, the
// areas from the labels that are tracker areas, and the kind from the label "bug".
func FromGitHub(repo string, issues []GitHubIssue, comments map[int32][]GitHubComment, now time.Time) ExportFile {
	out := ExportFile{
		Format: ExportFormat, Version: ExportVersion, ExportedAt: now.UTC(),
		Instance: ExportInstance{ID: "github:" + repo, Name: "GitHub " + repo},
	}
	for _, is := range issues {
		if is.PullRequest != nil {
			continue
		}
		it := ExportItem{
			Key:   GitHubItemKey(repo, is.Number),
			Label: fmt.Sprintf("GitHub issue %d", is.Number), Number: is.Number,
			Kind: "feature", Title: cut(strings.TrimSpace(is.Title), MaxTitle), Status: "backlog",
			Areas: []string{}, ReporterName: is.User.Login, CreatedAt: is.CreatedAt.UTC(),
			Links: []ExportLink{}, Comments: []ExportComment{},
		}
		n := is.Number
		it.GithubIssueNumber = &n
		if it.Title == "" {
			it.Title = fmt.Sprintf("GitHub issue %d", is.Number)
		}
		for _, l := range is.Labels {
			name := strings.TrimSpace(l.Name)
			switch {
			case name == "bug":
				it.Kind = "bug"
			case name == "verified":
				it.Verified = true
			case githubColumns[name] != "":
				it.Status = githubColumns[name]
			case slices.Contains(Priorities, name):
				p := name
				it.Priority = &p
			case slices.Contains(Areas, name) && !slices.Contains(it.Areas, name):
				it.Areas = append(it.Areas, name)
			}
		}
		body := ""
		if is.Body != nil {
			body = strings.TrimSpace(*is.Body)
		}
		if body == "" {
			body = "(The GitHub issue has no text.)"
		}
		body = cut(body, MaxText)
		if it.Kind == "bug" {
			it.WhatHappened = body
		} else {
			it.WhatItDoes = body
		}
		for _, c := range comments[is.Number] {
			text := strings.TrimSpace(c.Body)
			if text == "" {
				continue
			}
			ec := ExportComment{
				Key:        fmt.Sprintf("github:%s/comment/%d", repo, c.ID),
				AuthorName: c.User.Login, Body: cut(text, MaxText), CreatedAt: c.CreatedAt.UTC(),
			}
			if c.UpdatedAt.After(c.CreatedAt) {
				t := c.UpdatedAt.UTC()
				ec.EditedAt = &t
			}
			it.Comments = append(it.Comments, ec)
		}
		out.Items = append(out.Items, it)
	}
	slices.SortFunc(out.Items, func(a, b ExportItem) int { return int(a.Number - b.Number) })
	return out
}

// cut keeps at most max characters. A cut text ends with a note.
func cut(v string, max int) string {
	r := []rune(v)
	if len(r) <= max {
		return v
	}
	const note = "\n\n(The text is longer on GitHub.)"
	return string(r[:max-len([]rune(note))]) + note
}
