package auth

import (
	"bytes"
	"context"
	"log"
	"reflect"
	"strings"
	"testing"
)

func TestMailLogsExcludeMessageContents(t *testing.T) {
	for _, tt := range []struct {
		name   string
		mailer Mailer
	}{
		{"fallback", LogMailer{}},
		{"blocked recipient", NewAllowlistMailer(&inlineRecorder{}, "approved@example.test")},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var output bytes.Buffer
			previous := log.Writer()
			log.SetOutput(&output)
			t.Cleanup(func() { log.SetOutput(previous) })
			msg := Email{
				To: "private-recipient@example.test", Subject: "Private verification subject",
				TextBody: "https://town.example/set-password?token=raw-reset-token&email=private-recipient@example.test",
				HTMLBody: `<a href="https://town.example/verify-email?token=raw-verification-token">Private body</a>`,
				Inline:   []InlineImage{{Name: "private-license.jpg", ContentID: "private-image-id", ContentType: "image/jpeg", Data: []byte("private-image-bytes")}},
			}
			id, err := tt.mailer.Send(context.Background(), msg)
			if err != nil || id != "" {
				t.Fatalf("log-only send changed its result: id=%q err=%v", id, err)
			}
			logged := output.String()
			for _, secret := range []string{"raw-reset-token", "raw-verification-token", msg.To, msg.Subject, "Private body", "town.example", "private-license.jpg", "private-image-id", "private-image-bytes"} {
				if strings.Contains(logged, secret) {
					t.Fatalf("email content appeared in logs: %q", secret)
				}
			}
			if !strings.Contains(logged, "message content omitted") {
				t.Fatal("missing safe diagnostic")
			}
		})
	}
}

func TestAllowlistPassesMessageUnchanged(t *testing.T) {
	inner := &inlineRecorder{}
	mailer := NewAllowlistMailer(inner, "approved@example.test")
	msg := Email{
		To: "approved@example.test", Subject: "Verify your email",
		TextBody: "https://town.example/verify-email?token=synthetic-token",
		HTMLBody: "<p>synthetic content</p>", Track: false,
		Inline: []InlineImage{{Name: "synthetic.jpg", ContentID: "photo", Data: []byte{1, 2}}},
	}
	id, err := mailer.Send(context.Background(), msg)
	if err != nil || id != "id" || len(inner.got) != 1 || !reflect.DeepEqual(inner.got[0], msg) {
		t.Fatalf("allowed message changed: id=%q err=%v", id, err)
	}
}
