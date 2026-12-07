package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

// fakeGH answers `gh api` from a map of paths, and records each POST.
type fakeGH struct {
	pages    map[string]string
	posts    []string
	fail     bool
	failPost bool
}

func (f *fakeGH) call(args ...string) ([]byte, error) {
	if f.fail {
		return nil, errors.New("gh failed")
	}
	if len(args) > 2 && args[1] == "-X" {
		if f.failPost {
			return nil, errors.New("gh refused the comment")
		}
		f.posts = append(f.posts, strings.Join(args[3:], " "))
		return []byte("{}"), nil
	}
	if out, ok := f.pages[args[1]]; ok {
		return []byte(out), nil
	}
	return []byte("[]"), nil
}

var now = time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)

// The export step reads every page of the open issues and their comments, and writes a file
// that the tracker imports.
func TestExport(t *testing.T) {
	var many []string
	for i := 1; i <= 100; i++ {
		many = append(many, fmt.Sprintf(`{"number":%d,"title":"Issue %d","user":{"login":"a"},"created_at":"2026-12-01T10:00:00Z"}`, i, i))
	}
	f := &fakeGH{pages: map[string]string{
		"repos/o/r/issues?state=open&per_page=100&page=1":   "[" + strings.Join(many, ",") + "]",
		"repos/o/r/issues?state=open&per_page=100&page=2":   `[{"number":101,"title":"Last","labels":[{"name":"bug"}],"user":{"login":"b"},"created_at":"2026-12-01T10:00:00Z"},{"number":102,"title":"A PR","pull_request":{"url":"x"}}]`,
		"repos/o/r/issues/101/comments?per_page=100&page=1": `[{"id":5,"body":"Seen.","user":{"login":"c"},"created_at":"2026-12-02T10:00:00Z","updated_at":"2026-12-02T10:00:00Z"}]`,
	}}
	var out, errOut bytes.Buffer
	if err := run([]string{"export", "-repo", "o/r"}, f.call, nil, "", &out, &errOut, now); err != nil {
		t.Fatal(err)
	}
	var file tracker.ExportFile
	if err := json.Unmarshal(out.Bytes(), &file); err != nil {
		t.Fatal(err)
	}
	if len(file.Items) != 101 || file.Format != "pierkeeper-tracker" || !strings.Contains(errOut.String(), "Wrote 101 issues") {
		t.Fatalf("export: %d items, %s", len(file.Items), errOut.String())
	}
	last := file.Items[100]
	if last.Kind != "bug" || len(last.Comments) != 1 || last.Comments[0].AuthorName != "c" || !strings.Contains(out.String(), `"whatHappened"`) {
		t.Fatalf("the last issue: %+v", last)
	}
	if err := run([]string{"export"}, (&fakeGH{fail: true}).call, nil, "", &out, &errOut, now); err == nil {
		t.Fatal("a gh failure: no error")
	}
	if err := run([]string{"export"}, (&fakeGH{pages: map[string]string{"repos/arelplane/harbormaster/issues?state=open&per_page=100&page=1": "not json"}}).call, nil, "", &out, &errOut, now); err == nil {
		t.Fatal("a bad answer: no error")
	}
}

// The comment step adds the link to each GitHub issue that the tracker has, once.
func TestComment(t *testing.T) {
	var auth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		if r.URL.Path != "/api/v1/tracker/items" || r.URL.Query().Get("status") != "all" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, `[{"number":40,"githubIssueNumber":7},{"number":41,"githubIssueNumber":8},{"number":42}]`)
	}))
	defer srv.Close()
	f := &fakeGH{pages: map[string]string{
		"repos/o/r/issues/8/comments?per_page=100&page=1": `[{"id":1,"body":"` + strings.ReplaceAll(marker, `"`, `\"`) + `\nmoved"}]`,
	}}
	var out, errOut bytes.Buffer
	if err := run([]string{"comment", "-repo", "o/r", "-base", srv.URL + "/", "-dry-run"}, f.call, srv.Client(), "pkt_k", &out, &errOut, now); err != nil {
		t.Fatal(err)
	}
	if len(f.posts) != 0 || !strings.Contains(out.String(), "Would comment on issue 7: item 40") {
		t.Fatalf("dry run: %v %s", f.posts, out.String())
	}
	out.Reset()
	if err := run([]string{"comment", "-repo", "o/r", "-base", srv.URL}, f.call, srv.Client(), "pkt_k", &out, &errOut, now); err != nil {
		t.Fatal(err)
	}
	if auth != "Bearer pkt_k" {
		t.Fatalf("the key: %q", auth)
	}
	if len(f.posts) != 1 || !strings.Contains(f.posts[0], "repos/o/r/issues/7/comments") || !strings.Contains(f.posts[0], marker) ||
		!strings.Contains(f.posts[0], srv.URL+"/admin/tracker/40") || !strings.Contains(out.String(), "1 comments added, 1 issues had the comment already.") {
		t.Fatalf("comments: %v %s", f.posts, out.String())
	}

	for name, c := range map[string]struct {
		args []string
		key  string
	}{
		"no step":      {nil, "k"},
		"unknown step": {[]string{"push"}, "k"},
		"no base":      {[]string{"comment"}, "k"},
		"no key":       {[]string{"comment", "-base", srv.URL}, ""},
		"bad flag":     {[]string{"comment", "-nope"}, "k"},
		"tracker 404":  {[]string{"comment", "-base", srv.URL + "/wrong"}, "k"},
	} {
		if err := run(c.args, f.call, srv.Client(), c.key, &out, &errOut, now); err == nil {
			t.Fatalf("%s: no error", name)
		}
	}
	if err := run([]string{"comment", "-base", srv.URL}, (&fakeGH{fail: true}).call, srv.Client(), "k", &out, &errOut, now); err == nil {
		t.Fatal("a gh failure: no error")
	}
	if err := run([]string{"comment", "-repo", "o/r", "-base", srv.URL}, (&fakeGH{failPost: true}).call, srv.Client(), "k", &out, &errOut, now); err == nil ||
		!strings.Contains(err.Error(), "comment on issue 7") {
		t.Fatalf("a refused comment: %v", err)
	}

	// The tracker answers with text that is not a list.
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "not json") }))
	defer bad.Close()
	if err := run([]string{"comment", "-base", bad.URL}, f.call, bad.Client(), "k", &out, &errOut, now); err == nil ||
		!strings.Contains(err.Error(), "read the tracker list") {
		t.Fatalf("a bad list: %v", err)
	}
	// The tracker cannot be reached.
	bad.Close()
	if err := run([]string{"comment", "-base", bad.URL}, f.call, bad.Client(), "k", &out, &errOut, now); err == nil {
		t.Fatal("no tracker: no error")
	}
	if err := run([]string{"comment", "-base", "http://bad host"}, f.call, http.DefaultClient, "k", &out, &errOut, now); err == nil {
		t.Fatal("a bad address: no error")
	}
}
