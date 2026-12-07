// Command github-to-tracker moves the open GitHub issues into the tracker (#334).
//
//	github-to-tracker export [-repo owner/name] > issues.json
//	    Reads the open issues and their comments with `gh api` and writes a tracker import
//	    file. A super user imports the file with the Import button of the tracker.
//	github-to-tracker comment -base https://staging.pierkeeper.com [-repo owner/name] [-dry-run]
//	    After the import: adds a comment with the link to its tracker item to each GitHub issue
//	    that the tracker has. It reads the tracker API key from TRACKER_API_KEY. A second run
//	    skips the issues that have the comment already.
//
// The command needs `gh` signed in to GitHub. The server needs no GitHub credentials.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

// marker is in each comment that the command adds, so a second run finds it.
const marker = "<!-- pierkeeper-tracker -->"

// gh runs `gh` with the arguments and gives its output.
type gh func(args ...string) ([]byte, error)

func realGH(args ...string) ([]byte, error) {
	cmd := exec.Command("gh", args...) // #nosec G204 -- the arguments are API paths that this command builds
	cmd.Stderr = os.Stderr
	return cmd.Output()
}

func main() {
	if err := run(os.Args[1:], realGH, http.DefaultClient, os.Getenv("TRACKER_API_KEY"), os.Stdout, os.Stderr, time.Now()); err != nil {
		fmt.Fprintln(os.Stderr, "github-to-tracker:", err)
		os.Exit(1)
	}
}

func run(args []string, ghCall gh, client *http.Client, key string, stdout, stderr io.Writer, now time.Time) error {
	if len(args) == 0 {
		return errors.New("name a step: export or comment")
	}
	fs := flag.NewFlagSet(args[0], flag.ContinueOnError)
	fs.SetOutput(stderr)
	repo := fs.String("repo", "arelplane/harbormaster", "the GitHub repository, owner/name")
	base := fs.String("base", "", "comment: the address of the tracker instance, for example https://staging.pierkeeper.com")
	dry := fs.Bool("dry-run", false, "comment: write what the command would do, and do nothing")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	switch args[0] {
	case "export":
		file, err := export(ghCall, *repo, now)
		if err != nil {
			return err
		}
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(file); err != nil {
			return err
		}
		fmt.Fprintf(stderr, "Wrote %d issues. Import the file with the Import button of the tracker.\n", len(file.Items))
		return nil
	case "comment":
		if *base == "" {
			return errors.New("give -base, the address of the tracker instance")
		}
		if key == "" {
			return errors.New("set TRACKER_API_KEY to a tracker API key")
		}
		return comment(ghCall, client, strings.TrimRight(*base, "/"), key, *repo, *dry, stdout)
	default:
		return fmt.Errorf("unknown step %q: use export or comment", args[0])
	}
}

// pages reads every page of a list from the GitHub API.
func pages[T any](ghCall gh, path string) ([]T, error) {
	var all []T
	for page := 1; ; page++ {
		sep := "?"
		if strings.Contains(path, "?") {
			sep = "&"
		}
		out, err := ghCall("api", fmt.Sprintf("%s%sper_page=100&page=%d", path, sep, page))
		if err != nil {
			return nil, fmt.Errorf("gh api %s: %w", path, err)
		}
		var one []T
		if err := json.Unmarshal(out, &one); err != nil {
			return nil, fmt.Errorf("read %s: %w", path, err)
		}
		all = append(all, one...)
		if len(one) < 100 {
			return all, nil
		}
	}
}

func export(ghCall gh, repo string, now time.Time) (tracker.ExportFile, error) {
	issues, err := pages[tracker.GitHubIssue](ghCall, fmt.Sprintf("repos/%s/issues?state=open", repo))
	if err != nil {
		return tracker.ExportFile{}, err
	}
	comments := map[int32][]tracker.GitHubComment{}
	for _, is := range issues {
		if is.PullRequest != nil {
			continue
		}
		cs, err := pages[tracker.GitHubComment](ghCall, fmt.Sprintf("repos/%s/issues/%d/comments", repo, is.Number))
		if err != nil {
			return tracker.ExportFile{}, err
		}
		comments[is.Number] = cs
	}
	return tracker.FromGitHub(repo, issues, comments, now), nil
}

type summary struct {
	Number            int32  `json:"number"`
	GithubIssueNumber *int32 `json:"githubIssueNumber"`
}

func comment(ghCall gh, client *http.Client, base, key, repo string, dry bool, stdout io.Writer) error {
	req, err := http.NewRequest(http.MethodGet, base+"/api/v1/tracker/items?status=all", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("the tracker answered %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var items []summary
	if err := json.Unmarshal(body, &items); err != nil {
		return fmt.Errorf("read the tracker list: %w", err)
	}
	done, added := 0, 0
	for _, it := range items {
		if it.GithubIssueNumber == nil {
			continue
		}
		n := *it.GithubIssueNumber
		cs, err := pages[tracker.GitHubComment](ghCall, fmt.Sprintf("repos/%s/issues/%d/comments", repo, n))
		if err != nil {
			return err
		}
		has := false
		for _, c := range cs {
			if strings.Contains(c.Body, marker) {
				has = true
			}
		}
		if has {
			done++
			continue
		}
		link := fmt.Sprintf("%s/admin/tracker/%d", base, it.Number)
		text := fmt.Sprintf("%s\nThis issue moved to the PierKeeper tracker: item %d, %s.\n\n"+
			"Work on it there. This issue stays open until its work reaches `master`.", marker, it.Number, link)
		if dry {
			fmt.Fprintf(stdout, "Would comment on issue %d: item %d\n", n, it.Number)
			added++
			continue
		}
		if _, err := ghCall("api", "-X", "POST", fmt.Sprintf("repos/%s/issues/%d/comments", repo, n), "-f", "body="+text); err != nil {
			return fmt.Errorf("comment on issue %d: %w", n, err)
		}
		fmt.Fprintf(stdout, "Commented on issue %d: item %d\n", n, it.Number)
		added++
	}
	fmt.Fprintf(stdout, "%d comments added, %d issues had the comment already.\n", added, done)
	return nil
}
