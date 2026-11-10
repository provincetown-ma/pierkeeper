package auth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

// A person may have no email (migration 0112). Every mailer refuses an empty recipient with
// ErrNoRecipient, and a refused message reaches no provider. Callers log and skip.
func TestMailersRefuseAnEmptyRecipient(t *testing.T) {
	called := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		_, _ = w.Write([]byte(`{"MessageID":"x"}`))
	}))
	defer srv.Close()
	inner := &inlineRecorder{}
	for _, tt := range []struct {
		name   string
		mailer Mailer
	}{
		{"postmark", &PostmarkMailer{Token: "t", From: "a@b.test", Endpoint: srv.URL}},
		{"log", LogMailer{}},
		{"allowlist", NewAllowlistMailer(inner, "approved@example.test")},
	} {
		for _, to := range []string{"", "   "} {
			_, err := tt.mailer.Send(context.Background(), Email{To: to, Subject: "Hi", TextBody: "body"})
			if !errors.Is(err, ErrNoRecipient) {
				t.Fatalf("%s with To=%q: want ErrNoRecipient, got %v", tt.name, to, err)
			}
		}
	}
	if called {
		t.Fatal("Postmark was called for an empty recipient")
	}
}
