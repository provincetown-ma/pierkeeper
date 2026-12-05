package tracker

import (
	"strings"
	"testing"
)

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
	s.SetFeedbackPerHour(100)
	if s.feedbackLimit() != 100 {
		t.Fatalf("limit %d, want 100", s.feedbackLimit())
	}
	s.SetFeedbackPerHour(-5)
	if s.feedbackLimit() != FeedbackPerHour {
		t.Fatalf("a value below 1 gives %d, want the default", s.feedbackLimit())
	}
}
