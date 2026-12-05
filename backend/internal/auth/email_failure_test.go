package auth

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type failingMailer struct{}

func (failingMailer) Send(context.Context, Email) (string, error) {
	return "", errors.New("postmark: status 422, error code 400")
}

// A failed sign-in email writes an error log line (which the error report receives). Before,
// the error was discarded and a failed send left no trace. The line has the kind of email
// and the error, never the recipient or the link with its token.
func TestFailedAuthEmailIsLogged(t *testing.T) {
	var out bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&out, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	s := &Service{mailer: failingMailer{}, link: func(base, path, raw string) string { return base + path + "?token=" + raw }}
	s.email(context.Background(), nil, "https://pierkeeper.test", "private-person@example.test", kindSetPassword, "raw-secret-token")

	logged := out.String()
	for _, want := range []string{"level=ERROR", "auth: send email", "kind=set_password", "error code 400"} {
		if !strings.Contains(logged, want) {
			t.Fatalf("the log line has no %q: %s", want, logged)
		}
	}
	for _, secret := range []string{"private-person@example.test", "raw-secret-token", "pierkeeper.test"} {
		if strings.Contains(logged, secret) {
			t.Fatalf("the log line contains %q: %s", secret, logged)
		}
	}
}

// A refusal from Postmark keeps Postmark's error code, which says why (400: the From address
// is not a sender signature), and drops Postmark's message, which can name the recipient.
func TestPostmarkRefusalKeepsTheErrorCode(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(422)
		_, _ = w.Write([]byte(`{"ErrorCode":400,"Message":"The 'From' address you supplied is not a Sender Signature. To: private-person@example.test"}`))
	}))
	defer srv.Close()
	m := &PostmarkMailer{Token: "tok", From: "no-reply@pierkeeper.test", Endpoint: srv.URL, HTTP: srv.Client()}
	_, err := m.Send(context.Background(), Email{To: "private-person@example.test", Subject: "Hi", TextBody: "body"})
	if err == nil || err.Error() != "postmark: status 422, error code 400" {
		t.Fatalf("error = %v", err)
	}
}
