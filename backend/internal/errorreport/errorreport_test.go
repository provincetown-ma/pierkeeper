package errorreport

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/getsentry/sentry-go"
	"github.com/go-chi/chi/v5/middleware"
)

// start turns Sentry on with a mock transport and returns it. Each test gets a fresh hub.
func start(t *testing.T) *sentry.MockTransport {
	t.Helper()
	tr := &sentry.MockTransport{}
	on, err := Init(Options{DSN: "https://public@example.invalid/1", Environment: "test", Release: "abc123", Transport: tr})
	if err != nil || !on {
		t.Fatalf("Init = %v, %v; want true, nil", on, err)
	}
	t.Cleanup(func() { sentry.CurrentHub().BindClient(nil) })
	return tr
}

func TestInitWithoutDSNIsOff(t *testing.T) {
	on, err := Init(Options{})
	if on || err != nil {
		t.Fatalf("Init(no DSN) = %v, %v; want false, nil", on, err)
	}
}

func TestInitRejectsABadDSN(t *testing.T) {
	if _, err := Init(Options{DSN: "not a dsn"}); err == nil {
		t.Fatal("Init(bad DSN) returned no error")
	}
}

func TestTracesSampleRate(t *testing.T) {
	if got := (Options{Production: true}).TracesSampleRate(); got != 0.1 {
		t.Errorf("production rate = %v, want 0.1", got)
	}
	if got := (Options{}).TracesSampleRate(); got != 1.0 {
		t.Errorf("staging rate = %v, want 1.0", got)
	}
}

func TestHandlerWithoutSentryIsTheBase(t *testing.T) {
	base := slog.NewTextHandler(&bytes.Buffer{}, nil)
	if got := NewHandler(context.Background(), base, false); got != base {
		t.Fatalf("NewHandler(off) = %T, want the base handler", got)
	}
}

func TestErrorRecordBecomesAnIssue(t *testing.T) {
	tr := start(t)
	var out bytes.Buffer
	log := slog.New(NewHandler(context.Background(), slog.NewTextHandler(&out, nil), true)).
		With("tenant", "provincetown").WithGroup("mail")

	req := httptest.NewRequest("POST", "/x", nil)
	ctx := context.WithValue(req.Context(), middleware.RequestIDKey, "req-42")
	log.ErrorContext(ctx, "auth: send email", "err", errors.New("postmark: 503"), "to", "dock")

	if !strings.Contains(out.String(), "auth: send email") {
		t.Errorf("the base handler did not write the line: %q", out.String())
	}
	events := tr.Events()
	if len(events) != 1 {
		t.Fatalf("got %d events, want 1", len(events))
	}
	e := events[0]
	if e.Message != "auth: send email" || e.Level != sentry.LevelError {
		t.Errorf("message %q level %q", e.Message, e.Level)
	}
	if len(e.Exception) == 0 || !strings.Contains(e.Exception[len(e.Exception)-1].Value, "postmark: 503") {
		t.Errorf("the issue does not carry the error: %+v", e.Exception)
	}
	if e.Tags["request_id"] != "req-42" {
		t.Errorf("request_id tag = %q, want req-42", e.Tags["request_id"])
	}
	if log := e.Contexts["log"]; log["tenant"] != "provincetown" || log["mail.to"] != redacted {
		t.Errorf("log context = %v", log)
	}
	if e.Environment != "test" || e.Release != "abc123" {
		t.Errorf("environment %q release %q", e.Environment, e.Release)
	}
}

func TestErrorWithoutAnErrValueUsesTheMessage(t *testing.T) {
	tr := start(t)
	slog.New(NewHandler(context.Background(), slog.NewTextHandler(&bytes.Buffer{}, nil), true)).
		Log(context.Background(), slog.LevelError+4, "server: cannot start")
	events := tr.Events()
	if len(events) != 1 {
		t.Fatalf("got %d events, want 1", len(events))
	}
	if events[0].Level != sentry.LevelFatal {
		t.Errorf("level = %q, want fatal", events[0].Level)
	}
	if !strings.Contains(events[0].Exception[0].Value, "server: cannot start") {
		t.Errorf("exception = %+v", events[0].Exception)
	}
}

func TestInfoAndWarnMakeNoIssue(t *testing.T) {
	tr := start(t)
	log := slog.New(NewHandler(context.Background(), slog.NewTextHandler(&bytes.Buffer{}, nil), true))
	log.Info("email: using Postmark")
	log.Warn("cache miss")
	if n := len(tr.Events()); n != 0 {
		t.Fatalf("got %d events, want 0", n)
	}
}

func TestNoClientMakesNoIssue(t *testing.T) {
	sentry.CurrentHub().BindClient(nil)
	h := &issueHandler{}
	if err := h.Handle(context.Background(), slog.NewRecord(time.Time{}, slog.LevelError, "x", 0)); err != nil {
		t.Fatal(err)
	}
}

func TestInstallSetsTheDefaultLogger(t *testing.T) {
	prev := slog.Default()
	t.Cleanup(func() { slog.SetDefault(prev) })
	Install(context.Background(), false)
	if _, ok := slog.Default().Handler().(*slog.TextHandler); !ok {
		t.Fatalf("default handler = %T, want *slog.TextHandler", slog.Default().Handler())
	}
	Flush(0)
}
