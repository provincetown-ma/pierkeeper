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

func TestEnvironment(t *testing.T) {
	for _, c := range []struct{ in, env, tag string }{
		{"production", "production", ""},
		{"staging", "staging", ""},
		{"harbor-master-pr-12", "preview", "harbor-master-pr-12"},
		{"pr-7", "preview", "pr-7"},
		{"", "development", ""},
	} {
		env, tags := Environment(c.in)
		if env != c.env || tags["railway_environment"] != c.tag {
			t.Errorf("Environment(%q) = %q, %v; want %q, tag %q", c.in, env, tags, c.env, c.tag)
		}
	}
}

func TestTagsGoOnEveryEvent(t *testing.T) {
	tr := &sentry.MockTransport{}
	if _, err := Init(Options{DSN: "https://public@example.invalid/1", Environment: "preview",
		Tags: map[string]string{"railway_environment": "harbor-master-pr-12"}, Transport: tr}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		sentry.CurrentHub().Scope().RemoveTag("railway_environment")
		sentry.CurrentHub().BindClient(nil)
	})
	// A request's hub is a copy of the current hub (sentryhttp does the same).
	ctx := sentry.SetHubOnContext(context.Background(), sentry.CurrentHub().Clone())
	slog.New(NewHandler(ctx, slog.NewTextHandler(&bytes.Buffer{}, nil), true)).ErrorContext(ctx, "x")
	e := tr.Events()[0]
	if e.Environment != "preview" || e.Tags["railway_environment"] != "harbor-master-pr-12" {
		t.Fatalf("environment %q tags %v", e.Environment, e.Tags)
	}
}

func TestTrackTellsWhetherAnIssueWasMade(t *testing.T) {
	start(t)
	log := slog.New(NewHandler(context.Background(), slog.NewTextHandler(&bytes.Buffer{}, nil), true))
	ctx, reported := Track(context.Background())
	log.WarnContext(ctx, "only a warning")
	if reported() {
		t.Fatal("a warning made an issue")
	}
	log.ErrorContext(ctx, "a failure", "err", errors.New("boom"))
	if !reported() {
		t.Fatal("an Error record did not mark the request")
	}
}

func TestStart(t *testing.T) {
	prev := slog.Default()
	t.Cleanup(func() { slog.SetDefault(prev); sentry.CurrentHub().BindClient(nil) })

	if Start(context.Background(), "", "staging", "abc") {
		t.Fatal("Start without a DSN turned Sentry on")
	}
	if Start(context.Background(), "not a dsn", "staging", "abc") {
		t.Fatal("Start with a bad DSN turned Sentry on")
	}
	if !Start(context.Background(), "https://public@example.invalid/1", "harbor-master-pr-3", "abc") {
		t.Fatal("Start with a DSN left Sentry off")
	}
	opts := sentry.CurrentHub().Client().Options()
	if opts.Environment != "preview" || opts.Release != "abc" || opts.TracesSampleRate != 1.0 {
		t.Fatalf("options: environment %q release %q rate %v", opts.Environment, opts.Release, opts.TracesSampleRate)
	}
	if _, ok := slog.Default().Handler().(*slog.MultiHandler); !ok {
		t.Fatalf("default handler = %T, want the multi handler", slog.Default().Handler())
	}
	sentry.CurrentHub().Scope().RemoveTag("railway_environment")
}

func TestWithGroupEmptyNameIsTheSameHandler(t *testing.T) {
	h := &issueHandler{}
	if got := h.WithGroup(""); got != slog.Handler(h) {
		t.Fatalf("WithGroup(\"\") = %p, want the same handler %p", got, h)
	}
}
