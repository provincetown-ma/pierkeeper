package auth

import (
	"context"
	"log"
	"strings"
)

// AllowlistMailer wraps a Mailer and refuses to send to any address outside a configured
// allowlist. A refused message is logged and reported as sent, because all transactional
// mail here is best-effort and must never roll back the transaction that raised it.
//
// It exists for staging. That site is reachable by anyone, and its anonymous apply form
// emails whatever address the visitor types, so an unguarded mailer there lets a stranger
// send mail from our sending domain and spend the reputation our municipal mail depends
// on. The allowlist bounds that completely: staging can only reach addresses we own.
//
// An EMPTY allowlist means no restriction. That is production's setting, so wrapping the
// production mailer changes nothing.
type AllowlistMailer struct {
	Inner Mailer
	// allow holds lowercased entries: a full address ("dockmaster@example.com") or a
	// domain ("@example.com") that matches every address at that domain.
	allow []string
}

// NewAllowlistMailer parses a comma-separated allowlist and wraps inner.
//
// Entries may be a full address or a domain, with or without the leading "@": the three
// forms "@example.com", "example.com" and " Example.com " all match every address at
// example.com. An entry that is empty after trimming is ignored. If nothing usable
// remains, inner is returned unwrapped, so an unset variable cannot accidentally mute a
// municipality's mail.
func NewAllowlistMailer(inner Mailer, list string) Mailer {
	var allow []string
	for raw := range strings.SplitSeq(list, ",") {
		entry := strings.ToLower(strings.TrimSpace(raw))
		if entry == "" {
			continue
		}
		if !strings.Contains(entry, "@") {
			entry = "@" + entry // a bare domain matches every address at it
		}
		allow = append(allow, entry)
	}
	if len(allow) == 0 {
		return inner
	}
	return &AllowlistMailer{Inner: inner, allow: allow}
}

// Allowed reports whether this recipient may be mailed.
func (m *AllowlistMailer) Allowed(to string) bool {
	addr := strings.ToLower(strings.TrimSpace(to))
	if addr == "" {
		return false
	}
	for _, entry := range m.allow {
		// A domain entry starts with "@" and matches any address at that domain. A full
		// address entry contains a local part and must match exactly.
		if strings.HasPrefix(entry, "@") {
			if strings.HasSuffix(addr, entry) {
				return true
			}
			continue
		}
		if addr == entry {
			return true
		}
	}
	return false
}

func (m *AllowlistMailer) Send(ctx context.Context, msg Email) (string, error) {
	if !m.Allowed(msg.To) {
		// Log the whole message. On staging this is how a tester reads a claim or reset
		// link for an address that is not on the list, exactly as LogMailer behaves.
		log.Printf("[email] BLOCKED by allowlist: to=%s subject=%q\n%s", msg.To, msg.Subject, msg.TextBody)
		return "", nil
	}
	return m.Inner.Send(ctx, msg)
}
