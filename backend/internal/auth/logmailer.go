package auth

import (
	"context"
	"log"
)

// LogMailer records disabled delivery without exposing message contents or token links.
type LogMailer struct{}

func (LogMailer) Send(_ context.Context, _ Email) (string, error) {
	log.Print("[email] delivery disabled; message content omitted")
	return "", nil
}
