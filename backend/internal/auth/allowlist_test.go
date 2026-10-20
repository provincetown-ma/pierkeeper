package auth

import (
	"context"
	"testing"
)

type recordingMailer struct{ sent []string }

func (r *recordingMailer) Send(_ context.Context, m Email) (string, error) {
	r.sent = append(r.sent, m.To)
	return "provider-id", nil
}

func TestNewAllowlistMailerEmptyListDoesNotWrap(t *testing.T) {
	inner := &recordingMailer{}
	for _, list := range []string{"", "   ", " , ,  "} {
		if got := NewAllowlistMailer(inner, list); got != Mailer(inner) {
			t.Fatalf("list %q: an unusable allowlist must return the inner mailer unwrapped", list)
		}
	}
}

func TestAllowlistMailerAllowed(t *testing.T) {
	m, ok := NewAllowlistMailer(&recordingMailer{},
		" @harbormaster.boats , Example.com, Dockmaster@Town.example.gov ").(*AllowlistMailer)
	if !ok {
		t.Fatal("a non-empty allowlist must wrap the mailer")
	}

	cases := []struct {
		to   string
		want bool
	}{
		{"arel@harbormaster.boats", true},
		{"AREL@HARBORMASTER.BOATS", true}, // matching ignores case
		{"anyone@example.com", true},      // a bare domain entry matches the domain
		{"dockmaster@town.example.gov", true},
		{"  dockmaster@town.example.gov  ", true}, // surrounding space is ignored

		{"stranger@gmail.com", false},
		{"someone@town.example.gov", false}, // a full-address entry is not a domain entry
		{"", false},

		// A domain entry must not match an address that merely ends with those letters.
		{"attacker@notharbormaster.boats", false},
		{"attacker@evil.com/example.com", false},
	}
	for _, c := range cases {
		if got := m.Allowed(c.to); got != c.want {
			t.Errorf("Allowed(%q) = %v, want %v", c.to, got, c.want)
		}
	}
}

func TestAllowlistMailerBlocksAndReportsSuccess(t *testing.T) {
	inner := &recordingMailer{}
	m := NewAllowlistMailer(inner, "@harbormaster.boats")

	// A blocked send must not reach the provider, and must not return an error: every
	// caller treats mail as best-effort, and an error would be logged as a real failure.
	id, err := m.Send(context.Background(), Email{To: "stranger@gmail.com", Subject: "no"})
	if err != nil {
		t.Fatalf("a blocked send must not error: %v", err)
	}
	if id != "" {
		t.Fatalf("a blocked send must report no provider id, got %q", id)
	}
	if len(inner.sent) != 0 {
		t.Fatalf("the provider must not be called for a blocked address: %v", inner.sent)
	}

	if _, err := m.Send(context.Background(), Email{To: "arel@harbormaster.boats"}); err != nil {
		t.Fatalf("an allowed send must pass through: %v", err)
	}
	if len(inner.sent) != 1 || inner.sent[0] != "arel@harbormaster.boats" {
		t.Fatalf("allowed recipient should reach the provider: %v", inner.sent)
	}
}

type inlineRecorder struct{ got []Email }

func (r *inlineRecorder) Send(_ context.Context, m Email) (string, error) {
	r.got = append(r.got, m)
	return "id", nil
}

func TestAllowlistMailerKeepsInlineImages(t *testing.T) {
	inner := &inlineRecorder{}
	m := NewAllowlistMailer(inner, "@harbormaster.boats")
	msg := Email{To: "a@harbormaster.boats", Subject: "s",
		Inline: []InlineImage{{ContentID: "p1", Name: "p.jpg", ContentType: "image/jpeg", Data: []byte{1, 2}}}}
	if _, err := m.Send(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	if len(inner.got) != 1 || len(inner.got[0].Inline) != 1 || inner.got[0].Inline[0].ContentID != "p1" {
		t.Fatalf("the allowlist must pass inline images through, got %+v", inner.got)
	}
}
