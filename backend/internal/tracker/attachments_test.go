package tracker

import (
	"context"
	"errors"
	"strings"
	"testing"
)

// CleanFilename keeps only the name of the file: no folders, no control characters, no
// quotes, and at most MaxFilename characters.
func TestCleanFilename(t *testing.T) {
	for in, want := range map[string]string{
		`C:\Users\pete\screen.png`:      "screen.png",
		"/tmp/a/b/log.txt":              "log.txt",
		"bad\r\nname\".pdf":             "badname.pdf",
		"  spaced.png  ":                "spaced.png",
		"":                              "file",
		"..":                            "file",
		"dir/":                          "file",
		strings.Repeat("é", 300) + ".x": strings.Repeat("é", MaxFilename),
	} {
		if got := CleanFilename(in); got != want {
			t.Errorf("CleanFilename(%q) = %q, want %q", in, got, want)
		}
	}
}

// The rules refuse a file before the database or the bucket: empty, too large, or a type
// that the tracker does not accept. A service with no bucket says so.
func TestAddAttachmentRules(t *testing.T) {
	s := NewService(nil)
	ctx := context.Background()
	for name, in := range map[string]AttachmentInput{
		"empty":     {Filename: "a.txt"},
		"too large": {Filename: "a.pdf", File: append([]byte("%PDF-1.4 "), make([]byte, AttachmentMaxBytes)...)},
		"html":      {Filename: "a.png", File: []byte("<!DOCTYPE html><html></html>")},
		"gif":       {Filename: "a.gif", File: []byte("GIF89a......")},
	} {
		_, err := s.AddAttachment(ctx, Actor{}, 1, in)
		var r *Refusal
		if !errors.As(err, &r) || r.Field != "file" || r.Message == "" {
			t.Errorf("%s: %v", name, err)
		}
	}
	if _, err := s.AddAttachment(ctx, Actor{}, 1, AttachmentInput{Filename: "a.txt", File: []byte("hello")}); !errors.Is(err, ErrNoStorage) {
		t.Errorf("no bucket: %v", err)
	}
}
