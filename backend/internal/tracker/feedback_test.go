package tracker

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

var (
	testPNG  = append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"), make([]byte, 32)...)
	testJPEG = append([]byte("\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"), make([]byte, 32)...)
)

type spyFeedbackBlob struct {
	puts    []string
	deletes []string
	failOn  int
}

func (b *spyFeedbackBlob) Put(_ context.Context, key string, r io.Reader, _ int64) error {
	b.puts = append(b.puts, key)
	if b.failOn > 0 && len(b.puts) == b.failOn {
		return errors.New("put failed")
	}
	_, _ = io.Copy(io.Discard, r)
	return nil
}

func (b *spyFeedbackBlob) Get(context.Context, string) (io.ReadCloser, error) {
	return io.NopCloser(bytes.NewReader(nil)), nil
}

func (b *spyFeedbackBlob) Delete(_ context.Context, key string) error {
	b.deletes = append(b.deletes, key)
	return nil
}

func TestFeedbackTitle(t *testing.T) {
	long := strings.Repeat("é", 120)
	for _, c := range []struct{ in, want string }{
		{"  The map is blank.\nMore text.", "The map is blank."},
		{"Tabs\tand   spaces", "Tabs and spaces"},
		{"\r\n\nSecond line first", "Second line first"},
		{long, strings.Repeat("é", 79) + "…"},
	} {
		if got := FeedbackTitle(c.in); got != c.want {
			t.Fatalf("FeedbackTitle(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestFeedbackPageDropsQueryAndFragment(t *testing.T) {
	got, err := feedbackPage(" https://user:pw@pierkeeper.com/ptown/pay?token=x#top ")
	if err != nil || got != "https://pierkeeper.com/ptown/pay" {
		t.Fatalf("feedbackPage = %q, %v", got, err)
	}
	for _, bad := range []string{"", "/ptown/", "ftp://x.test/", "https://" + strings.Repeat("a", MaxURL)} {
		if _, err := feedbackPage(bad); err == nil {
			t.Fatalf("feedbackPage(%q) passed, want a refusal", bad)
		}
	}
}

func TestSenderName(t *testing.T) {
	if senderName(Sender{Email: " a@x.test "}) != "a@x.test" || senderName(Sender{DisplayName: "Ann"}) != "Ann" ||
		senderName(Sender{}) != "A person with no email" {
		t.Fatal("senderName")
	}
}

func TestFeedbackLimit(t *testing.T) {
	s := &Service{}
	if s.feedbackLimit() != FeedbackPerHour {
		t.Fatalf("default limit %d", s.feedbackLimit())
	}
	if FeedbackPerHour != 100 {
		t.Fatalf("the default is %d, want 100", FeedbackPerHour)
	}
	s.SetFeedbackPerHour(20)
	if s.feedbackLimit() != 20 {
		t.Fatalf("limit %d, want 20", s.feedbackLimit())
	}
	s.SetFeedbackPerHour(-5)
	if s.feedbackLimit() != FeedbackPerHour {
		t.Fatalf("a value below 1 gives %d, want the default", s.feedbackLimit())
	}
}

func TestPrepareFeedbackImages(t *testing.T) {
	tooMany := make([]FeedbackImage, MaxFeedbackImages+1)
	for i := range tooMany {
		tooMany[i] = FeedbackImage{Filename: "shot.png", File: testPNG}
	}
	for name, imgs := range map[string][]FeedbackImage{
		"too many":  tooMany,
		"empty":     {{Filename: "a.png"}},
		"too large": {{Filename: "a.png", File: append(append([]byte{}, testPNG...), make([]byte, MaxFeedbackImageBytes)...)}},
		"html":      {{Filename: "a.png", File: []byte("<!DOCTYPE html><html></html>")}},
		"pdf":       {{Filename: "a.pdf", File: []byte("%PDF-1.4 rest of file")}},
		"gif":       {{Filename: "a.gif", File: []byte("GIF89a......")}},
	} {
		_, err := prepareFeedbackImages(imgs)
		var r *Refusal
		if !errors.As(err, &r) || r.Status != http.StatusBadRequest || r.Field != "images" || r.Message == "" {
			t.Fatalf("%s: got %v, want 400 refusal on images", name, err)
		}
	}

	got, err := prepareFeedbackImages([]FeedbackImage{
		{Filename: "", File: testPNG},
		{Filename: "  ", File: testJPEG},
		{Filename: `C:\shots\my "shot".png`, File: testPNG},
	})
	if err != nil {
		t.Fatalf("prepare valid images: %v", err)
	}
	if got[0].filename != "screenshot-1.png" || got[0].contentType != "image/png" {
		t.Fatalf("first image: %+v", got[0])
	}
	if got[1].filename != "screenshot-2.jpg" || got[1].contentType != "image/jpeg" {
		t.Fatalf("second image: %+v", got[1])
	}
	if got[2].filename != "my shot.png" || got[2].contentType != "image/png" {
		t.Fatalf("third image: %+v", got[2])
	}
}

func TestDeleteBlobs(t *testing.T) {
	b := &spyFeedbackBlob{}
	s := &Service{blob: b}
	s.deleteBlobs(context.Background(), []string{"tracker/1", "tracker/2"})
	if len(b.deletes) != 2 || b.deletes[0] != "tracker/1" || b.deletes[1] != "tracker/2" {
		t.Fatalf("deletes: %v", b.deletes)
	}
}
