package auth

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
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

func (m *PostmarkMailer) Send(ctx context.Context, msg Email) (string, error) {
	if err := checkRecipient(msg.To); err != nil {
		return "", err
	}
	endpoint := m.Endpoint
	if endpoint == "" {
		endpoint = postmarkEndpoint
	}
	client := m.HTTP
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}

	body := map[string]any{
		"From":          m.From,
		"To":            msg.To,
		"Subject":       msg.Subject,
		"HtmlBody":      msg.HTMLBody,
		"TextBody":      msg.TextBody,
		"MessageStream": "outbound",
	}
	// Open + click tracking, opt-in per message (Email.Track). Postmark returns Open/Click
	// events to the configured webhook keyed by the MessageID we capture below.
	if msg.Track {
		body["TrackOpens"] = true
		body["TrackLinks"] = "HtmlAndText"
	}
	// Extra headers, in the order of their names so that the payload is stable.
	if len(msg.Headers) > 0 {
		names := make([]string, 0, len(msg.Headers))
		for n := range msg.Headers {
			names = append(names, n)
		}
		sort.Strings(names)
		hs := make([]map[string]string, 0, len(names))
		for _, n := range names {
			hs = append(hs, map[string]string{"Name": n, "Value": msg.Headers[n]})
		}
		body["Headers"] = hs
	}
	// Inline images: Postmark attachments with a ContentID. The HTML refers to them as
	// src="cid:<id>"; Postmark wants the ContentID with the "cid:" prefix.
	if len(msg.Inline) > 0 {
		atts := make([]map[string]any, 0, len(msg.Inline))
		for _, im := range msg.Inline {
			atts = append(atts, map[string]any{
				"Name":        im.Name,
				"Content":     base64.StdEncoding.EncodeToString(im.Data),
				"ContentType": im.ContentType,
				"ContentID":   "cid:" + im.ContentID,
			})
		}
		body["Attachments"] = atts
	}
	payload, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Postmark-Server-Token", m.Token)

	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		// Postmark's ErrorCode says why it refused (for example 400: the From address is not a
		// sender signature). The error keeps only the number: Postmark's Message can contain the
		// recipient's address, and the error goes to the logs.
		var refusal struct {
			ErrorCode int `json:"ErrorCode"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&refusal) // best-effort: a parse miss gives code 0
		return "", fmt.Errorf("postmark: status %d, error code %d", resp.StatusCode, refusal.ErrorCode)
	}
	var out struct {
		MessageID string `json:"MessageID"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&out) // best-effort: a parse miss just means no tracking id
	return out.MessageID, nil
}
