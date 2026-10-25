package auth

import (
	"context"
	"log"
)

// LogMailer prints emails to the log — the dev fallback used when Postmark is not
// configured. Verification/claim/reset links land in the server log.
type LogMailer struct{}

func (LogMailer) Send(_ context.Context, m Email) (string, error) {
	log.Printf("[email] to=%s subject=%q\n%s", m.To, m.Subject, m.TextBody)
	for _, im := range m.Inline {
		log.Printf("[email]   inline image %s (%s, %d bytes, cid:%s)", im.Name, im.ContentType, len(im.Data), im.ContentID)
	}
	return "", nil
}
