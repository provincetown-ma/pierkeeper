package errorreport

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/getsentry/sentry-go"
	"github.com/getsentry/sentry-go/attribute"
)

func TestScrubText(t *testing.T) {
	in := "sent to dock.master@town.example.gov: link https://x/set-password?token=abc123&a=1 password=hunter2"
	got := scrubText(in)
	for _, leak := range []string{"dock.master@town.example.gov", "abc123", "hunter2"} {
		if strings.Contains(got, leak) {
			t.Errorf("scrubText left %q in %q", leak, got)
		}
	}
	if !strings.Contains(got, "[email]") || !strings.Contains(got, "token=[redacted]") || !strings.Contains(got, "&a=1") {
		t.Errorf("scrubText = %q", got)
	}
}

func TestSensitiveKey(t *testing.T) {
	for _, k := range []string{"to", "mail.to", "Email", "phone"} {
		if !sensitiveKey(k) {
			t.Errorf("sensitiveKey(%q) = false", k)
		}
	}
	for _, k := range []string{"kind", "tenant", "err"} {
		if sensitiveKey(k) {
			t.Errorf("sensitiveKey(%q) = true", k)
		}
	}
}

// An Error record with an address in the message, the error and an attribute reaches
// Sentry without the address.
func TestIssueHasNoPersonalData(t *testing.T) {
	tr := start(t)
	log := slog.New(NewHandler(context.Background(), slog.NewTextHandler(&bytes.Buffer{}, nil), true))
	log.Error("tracking: mail to ann@example.com failed", "to", "ann@example.com",
		"note", "bob@example.com", "err", errors.New("postmark rejected ann@example.com"))
	events := tr.Events()
	if len(events) != 1 {
		t.Fatalf("got %d events, want 1", len(events))
	}
	e := events[0]
	var all strings.Builder
	all.WriteString(e.Message)
	for _, x := range e.Exception {
		all.WriteString(x.Value)
	}
	for _, v := range e.Contexts["log"] {
		all.WriteString(v.(string))
	}
	if strings.Contains(all.String(), "@example.com") {
		t.Fatalf("an address reached Sentry: %q", all.String())
	}
	if e.Contexts["log"]["to"] != redacted {
		t.Errorf("to = %v, want %q", e.Contexts["log"]["to"], redacted)
	}
}

func TestScrubEventRequestAndBreadcrumbs(t *testing.T) {
	e := &sentry.Event{
		Request:     &sentry.Request{URL: "https://p/verify-email?token=t1", QueryString: "token=t1"},
		Breadcrumbs: []*sentry.Breadcrumb{{Message: "GET /reset?token=t2"}},
	}
	e = scrubEvent(e, nil)
	if strings.Contains(e.Request.URL+e.Request.QueryString+e.Breadcrumbs[0].Message, "t1") ||
		strings.Contains(e.Breadcrumbs[0].Message, "t2") {
		t.Fatalf("a token reached Sentry: %+v %+v", e.Request, e.Breadcrumbs[0])
	}
}

func TestScrubLog(t *testing.T) {
	l := &sentry.Log{
		Body: "payment refunded by ann@example.com",
		Attributes: map[string]attribute.Value{
			"to":            attribute.StringValue("ann@example.com"),
			"note":          attribute.StringValue("call bob@example.com"),
			"count":         attribute.Int64Value(3),
			"sentry.origin": attribute.StringValue("auto.log.slog"),
		},
	}
	l = scrubLog(l)
	if strings.Contains(l.Body, "@") || l.Attributes["to"].AsString() != redacted ||
		strings.Contains(l.Attributes["note"].AsString(), "@") {
		t.Fatalf("log = %+v", l)
	}
	if l.Attributes["count"].AsInt64() != 3 || l.Attributes["sentry.origin"].AsString() != "auto.log.slog" {
		t.Fatalf("scrubLog changed a value it must keep: %+v", l.Attributes)
	}
}

func TestFatalReportsThenExits(t *testing.T) {
	tr := start(t)
	prev := slog.Default()
	t.Cleanup(func() { slog.SetDefault(prev); exit = func(int) {} })
	slog.SetDefault(slog.New(NewHandler(context.Background(), slog.NewTextHandler(&bytes.Buffer{}, nil), true)))
	code := -1
	exit = func(c int) { code = c }

	Fatal("server: db pool", "err", errors.New("connection refused"))

	if code != 1 {
		t.Fatalf("exit code = %d, want 1", code)
	}
	// Flush also sends the batch of Sentry Logs; count only the issues.
	issues := 0
	for _, e := range tr.Events() {
		if len(e.Exception) > 0 {
			issues++
		}
	}
	if issues != 1 {
		t.Fatalf("got %d issues, want 1 before the exit", issues)
	}
}

func TestEmptyGroupAndAttrsAreIgnored(t *testing.T) {
	tr := start(t)
	log := slog.New(NewHandler(context.Background(), slog.NewTextHandler(&bytes.Buffer{}, nil), true)).WithGroup("")
	log.Error("x", slog.Attr{}, "kind", "reset")
	ctx := tr.Events()[0].Contexts["log"]
	if len(ctx) != 1 || ctx["kind"] != "reset" {
		t.Fatalf("log context = %v, want only kind=reset", ctx)
	}
}
