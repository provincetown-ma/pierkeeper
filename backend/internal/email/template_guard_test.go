package email

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Every email uses the one design (Render). This guard reads the backend source: a file that
// sets an email's HTMLBody must also call email.Render, so a hand-written HTML body fails
// here. The mail transport itself (which only moves HTMLBody along) is allowed.
func TestEveryEmailUsesTheTemplate(t *testing.T) {
	transport := map[string]bool{
		"internal/auth/mailer.go":   true, // defines Email
		"internal/auth/postmark.go": true, // sends msg.HTMLBody to the provider
	}
	root := filepath.Join("..", "..")
	checked := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if path == root {
				return nil // its name is ".."
			}
			if name := d.Name(); name == "node_modules" || name == "gen" || strings.HasPrefix(name, ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		if transport[rel] || strings.HasPrefix(rel, "internal/email/") {
			return nil
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		src := string(b)
		if !strings.Contains(src, "HTMLBody:") {
			return nil
		}
		checked++
		if !strings.Contains(src, "email.Render(") {
			t.Errorf("%s builds an email without email.Render: use the shared design (internal/email)", rel)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if checked < 5 {
		t.Fatalf("the guard found only %d files that send email: it may not be reading the source", checked)
	}
}
