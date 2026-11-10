package applications

import (
	"context"
	"errors"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/email"
	"github.com/google/uuid"
)

type countingMailer struct{ sent int }

func (c *countingMailer) Send(_ context.Context, _ auth.Email) (string, error) {
	c.sent++
	return "id", nil
}

// A person may have no email. An applicant email for that person is skipped: no send, no
// email_messages row (the store is nil here, so any database access would panic).
func TestSendMessageSkipsAPersonWithNoEmail(t *testing.T) {
	m := &countingMailer{}
	s := &Service{mailer: m}
	id, err := s.sendMessageInline(context.Background(), uuid.New(), "  ", "Subject",
		email.Message{Heading: "Hi", Body: []string{"x"}}, emailMeta{Kind: "test"}, true, nil)
	if !errors.Is(err, auth.ErrNoRecipient) || id != "" {
		t.Fatalf("want ErrNoRecipient and no id, got %q %v", id, err)
	}
	if m.sent != 0 {
		t.Fatalf("the mailer was called %d times", m.sent)
	}
}
