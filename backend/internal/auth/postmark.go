package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

const postmarkEndpoint = "https://api.postmarkapp.com/email"

// PostmarkMailer sends via Postmark's HTTP API.
type PostmarkMailer struct {
	Token    string
	From     string
	Endpoint string       // defaults to postmarkEndpoint
	HTTP     *http.Client // defaults to a 10s client
}

func (m *PostmarkMailer) Send(ctx context.Context, msg Email) error {
	endpoint := m.Endpoint
	if endpoint == "" {
		endpoint = postmarkEndpoint
	}
	client := m.HTTP
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}

	payload, _ := json.Marshal(map[string]string{
		"From":          m.From,
		"To":            msg.To,
		"Subject":       msg.Subject,
		"HtmlBody":      msg.HTMLBody,
		"TextBody":      msg.TextBody,
		"MessageStream": "outbound",
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Postmark-Server-Token", m.Token)

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("postmark: status %d", resp.StatusCode)
	}
	return nil
}
