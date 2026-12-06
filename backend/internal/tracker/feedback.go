package tracker

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// The feedback button (#25). A signed-in person sends a problem or an idea from any page. The
// service files it as a new item in the backlog with source "feedback". The person is not a
// super user and never sees the tracker.

// The limits of a feedback message.
const (
	MaxFeedbackMessage   = 5000
	MaxFeedbackBrowser   = 300
	FeedbackPerHour      = 100 // the default; FEEDBACK_PER_HOUR changes it (SetFeedbackPerHour)
	feedbackTitleRunes   = 80
	maxFeedbackDimension = 100000
)

// Sender is the signed-in person who sends feedback.
type Sender struct {
	IdentityID  uuid.UUID
	Email       string
	DisplayName string
}

// Feedback is one message from the feedback button. Kind is "problem" or "idea". TenantID is
// the municipality of the request's path (nil at the root of the host).
type Feedback struct {
	Kind         string
	Message      string
	PageURL      string
	Browser      string
	ScreenWidth  *int
	ScreenHeight *int
	TenantID     *uuid.UUID
}

// SetFeedbackPerHour sets how many messages one person can send in one hour. A value below 1
// keeps the default, FeedbackPerHour.
func (s *Service) SetFeedbackPerHour(n int) {
	if n < 1 {
		n = 0
	}
	s.feedbackPerHour = n
}

func (s *Service) feedbackLimit() int {
	if s.feedbackPerHour > 0 {
		return s.feedbackPerHour
	}
	return FeedbackPerHour
}

// SendFeedback files the message as a new tracker item and gives its number. It refuses a
// message that is not valid (400) and a message over the limit of one person in one hour (429).
func (s *Service) SendFeedback(ctx context.Context, from Sender, f Feedback) (int32, error) {
	if from.IdentityID == uuid.Nil {
		return 0, fmt.Errorf("tracker: feedback needs a sender")
	}
	var kind string
	switch strings.TrimSpace(f.Kind) {
	case "problem":
		kind = "bug"
	case "idea":
		kind = "feature"
	default:
		return 0, bad("kind", "Choose a problem or an idea.")
	}
	msg := strings.TrimSpace(f.Message)
	if msg == "" {
		return 0, bad("message", "Write your message.")
	}
	if utf8.RuneCountInString(msg) > MaxFeedbackMessage {
		return 0, bad("message", fmt.Sprintf("Write at most %d characters.", MaxFeedbackMessage))
	}
	page, err := feedbackPage(f.PageURL)
	if err != nil {
		return 0, err
	}
	browser := strings.Join(strings.Fields(f.Browser), " ")
	if utf8.RuneCountInString(browser) > MaxFeedbackBrowser {
		browser = string([]rune(browser)[:MaxFeedbackBrowser])
	}
	for _, d := range []struct {
		field string
		v     *int
	}{{"screenWidth", f.ScreenWidth}, {"screenHeight", f.ScreenHeight}} {
		if d.v != nil && (*d.v < 0 || *d.v > maxFeedbackDimension) {
			return 0, bad(d.field, "Send the size of the window in pixels.")
		}
	}
	text := msg + feedbackContext(browser, f.ScreenWidth, f.ScreenHeight)
	p := gen.InsertTrackerFeedbackItemParams{
		Kind: kind, Title: FeedbackTitle(msg), PageUrl: page, TenantID: pgID(f.TenantID),
		ReporterIdentityID: pgID(&from.IdentityID), ReporterName: senderName(from),
	}
	if kind == "bug" {
		p.WhatHappened = text
	} else {
		p.WhatItDoes = text
	}

	var number int32
	var item Item
	actor := Actor{ID: from.IdentityID, Email: p.ReporterName}
	err = s.store.WithTx(ctx, func(q *gen.Queries) error {
		if err := q.LockTrackerFeedbackSender(ctx, from.IdentityID); err != nil {
			return err
		}
		n, err := q.CountRecentTrackerFeedback(ctx, from.IdentityID)
		if err != nil {
			return err
		}
		if limit := s.feedbackLimit(); int(n) >= limit {
			return &Refusal{Status: http.StatusTooManyRequests, Message: fmt.Sprintf(
				"You sent %d messages in the last hour. Send this message later.", limit)}
		}
		if f.TenantID != nil {
			ok, err := q.TrackerTenantExists(ctx, *f.TenantID)
			if err != nil {
				return err
			}
			if !ok {
				p.TenantID = pgID(nil)
			}
		}
		row, err := q.InsertTrackerFeedbackItem(ctx, p)
		if err != nil {
			return err
		}
		number = row.Number
		if err := audit(ctx, q, actor, "tracker.item.create", map[string]any{
			"item": row.ID, "number": row.Number, "kind": row.Kind, "title": row.Title,
			"status": row.Status, "source": row.Source,
		}); err != nil {
			return err
		}
		// The history starts with the filing (#303).
		if err := event(ctx, q, actor, row.ID, "created", nil); err != nil {
			return err
		}
		item, err = s.read(ctx, q, row.Number)
		return err
	})
	if err != nil {
		return 0, err
	}
	// The super users get the email about a new item (#303).
	s.emailNewItem(ctx, actor, item)
	return number, nil
}

// FeedbackTitle is the title of a feedback item: the first line of the message, at most 80
// characters.
func FeedbackTitle(msg string) string {
	line := strings.TrimSpace(msg)
	if i := strings.IndexAny(line, "\r\n"); i >= 0 {
		line = line[:i]
	}
	line = strings.Join(strings.Fields(line), " ")
	if r := []rune(line); len(r) > feedbackTitleRunes {
		line = strings.TrimSpace(string(r[:feedbackTitleRunes-1])) + "…"
	}
	return line
}

// feedbackPage checks the address of the page and drops the query and the fragment: they can
// hold a token, such as a purchase link.
func feedbackPage(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if raw == "" || err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || len(raw) > MaxURL {
		return "", bad("pageUrl", "Send the full address of the page.")
	}
	u.RawQuery, u.ForceQuery, u.Fragment, u.RawFragment, u.User = "", false, "", "", nil
	return u.String(), nil
}

// feedbackContext is the part of the text that the browser sent: the browser and the size of
// the window. The page and the municipality have their own fields.
func feedbackContext(browser string, w, h *int) string {
	var b strings.Builder
	b.WriteString("\n\n---\nSent with the feedback button.")
	if browser != "" {
		b.WriteString("\nBrowser: " + browser)
	}
	if w != nil && h != nil {
		fmt.Fprintf(&b, "\nWindow: %d × %d pixels", *w, *h)
	}
	return b.String()
}

// senderName is the name that the item shows for the sender: the email, else the name.
func senderName(from Sender) string {
	if e := strings.TrimSpace(from.Email); e != "" {
		return e
	}
	if n := strings.TrimSpace(from.DisplayName); n != "" {
		return n
	}
	return "A person with no email"
}
