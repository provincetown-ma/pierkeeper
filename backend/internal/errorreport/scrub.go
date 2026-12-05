package errorreport

import (
	"log/slog"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/getsentry/sentry-go"
	"github.com/getsentry/sentry-go/attribute"
)

// The server logs residents' personal data in some lines (an email address, a link with a
// token). Each event and each log entry passes through scrub before it leaves for Sentry.

var (
	emailRE = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)
	// A secret in a query string or a key=value pair: token=…, password=…, and so on.
	secretRE = regexp.MustCompile(`(?i)\b(token|password|secret|key|code|session)=([^&\s"']+)`)
)

// sensitiveKeys are attribute keys whose values never go to Sentry. The match is on the
// last part of the key ("mail.to" → "to").
var sensitiveKeys = map[string]bool{
	"to": true, "from": true, "email": true, "emails": true, "phone": true, "address": true,
	"name": true, "password": true, "token": true, "secret": true, "cookie": true,
}

const redacted = "[redacted]"

// scrubText replaces email addresses and secrets in s.
func scrubText(s string) string {
	s = emailRE.ReplaceAllString(s, "[email]")
	return secretRE.ReplaceAllString(s, "${1}="+redacted)
}

func sensitiveKey(k string) bool {
	if i := strings.LastIndexByte(k, '.'); i >= 0 {
		k = k[i+1:]
	}
	return sensitiveKeys[strings.ToLower(k)]
}

// scrubEvent is the client's BeforeSend: issues, panics and messages.
func scrubEvent(e *sentry.Event, _ *sentry.EventHint) *sentry.Event {
	e.Message = scrubText(e.Message)
	for i := range e.Exception {
		e.Exception[i].Value = scrubText(e.Exception[i].Value)
		e.Exception[i].Type = scrubText(e.Exception[i].Type)
	}
	for name, ctx := range e.Contexts {
		for k, v := range ctx {
			if sensitiveKey(k) {
				ctx[k] = redacted
			} else if s, ok := v.(string); ok {
				ctx[k] = scrubText(s)
			}
		}
		e.Contexts[name] = ctx
	}
	if e.Request != nil {
		e.Request.QueryString = scrubText(e.Request.QueryString)
		e.Request.URL = scrubText(e.Request.URL)
	}
	for _, b := range e.Breadcrumbs {
		b.Message = scrubText(b.Message)
	}
	return e
}

// scrubLog is the client's BeforeSendLog: Sentry Logs.
func scrubLog(l *sentry.Log) *sentry.Log {
	l.Body = scrubText(l.Body)
	for k, v := range l.Attributes {
		if strings.HasPrefix(k, "sentry.") {
			continue
		}
		if sensitiveKey(k) {
			l.Attributes[k] = attribute.StringValue(redacted)
		} else if v.Type() == attribute.STRING {
			l.Attributes[k] = attribute.StringValue(scrubText(v.AsString()))
		}
	}
	return l
}

// exit is os.Exit; a test replaces it.
var exit = os.Exit

// Fatal reports a fatal error, waits at most 2 seconds for Sentry, and stops the process.
// Use it in place of log.Fatal: log.Fatal exits before Sentry sends anything.
func Fatal(msg string, args ...any) {
	slog.Error(msg, args...)
	Flush(2 * time.Second)
	exit(1)
}
