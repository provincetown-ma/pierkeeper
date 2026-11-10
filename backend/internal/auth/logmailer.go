package auth

import (
	"context"
	"log"
)

// LogMailer records disabled delivery without exposing message contents or token links.
type LogMailer struct{}

func (LogMailer) Send(_ context.Context, msg Email) (string, error) {
	if err := checkRecipient(msg.To); err != nil {
		return "", err
	}
	log.Print("[email] delivery disabled; message content omitted")
	return "", nil
}
