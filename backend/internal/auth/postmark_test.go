package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPostmarkMailerPostsExpectedRequest(t *testing.T) {
	var gotToken, gotFrom, gotTo string
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotToken = r.Header.Get("X-Postmark-Server-Token")
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		gotFrom, _ = gotBody["From"].(string)
		gotTo, _ = gotBody["To"].(string)
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{"ErrorCode":0,"MessageID":"abc-123"}`))
	}))
	defer srv.Close()

	m := &PostmarkMailer{Token: "tok", From: "no-reply@harbor.app", Endpoint: srv.URL, HTTP: srv.Client()}

	// Untracked send: no TrackOpens/TrackLinks; MessageID is returned.
	id, err := m.Send(context.Background(), Email{To: "x@y.test", Subject: "Hi", TextBody: "body"})
	if err != nil {
		t.Fatal(err)
	}
	if id != "abc-123" {
		t.Fatalf("MessageID = %q, want abc-123", id)
	}
	if gotToken != "tok" || gotFrom != "no-reply@harbor.app" || gotTo != "x@y.test" {
		t.Fatalf("unexpected request: token=%s from=%s to=%s", gotToken, gotFrom, gotTo)
	}
	if _, ok := gotBody["TrackOpens"]; ok {
		t.Fatal("untracked send should not set TrackOpens")
	}

	// Tracked send: TrackOpens true + TrackLinks HtmlAndText.
	if _, err := m.Send(context.Background(), Email{To: "x@y.test", Subject: "Hi", TextBody: "body", Track: true}); err != nil {
		t.Fatal(err)
	}
	if to, _ := gotBody["TrackOpens"].(bool); !to {
		t.Fatalf("tracked send TrackOpens = %v, want true", gotBody["TrackOpens"])
	}
	if tl, _ := gotBody["TrackLinks"].(string); tl != "HtmlAndText" {
		t.Fatalf("tracked send TrackLinks = %q, want HtmlAndText", tl)
	}
}

func TestPostmarkMailerSendsInlineImages(t *testing.T) {
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		_, _ = w.Write([]byte(`{"ErrorCode":0,"MessageID":"m-1"}`))
	}))
	defer srv.Close()
	m := &PostmarkMailer{Token: "tok", From: "no-reply@harbor.app", Endpoint: srv.URL, HTTP: srv.Client()}

	// No inline images: no Attachments key.
	if _, err := m.Send(context.Background(), Email{To: "x@y.test", Subject: "Hi"}); err != nil {
		t.Fatal(err)
	}
	if _, ok := gotBody["Attachments"]; ok {
		t.Fatal("a message with no inline image must not send Attachments")
	}

	data := []byte{0xFF, 0xD8, 0xFF, 0xD9}
	if _, err := m.Send(context.Background(), Email{To: "x@y.test", Subject: "Hi", HTMLBody: `<img src="cid:p1">`,
		Inline: []InlineImage{{ContentID: "p1", Name: "photo-1.jpg", ContentType: "image/jpeg", Data: data}}}); err != nil {
		t.Fatal(err)
	}
	atts, ok := gotBody["Attachments"].([]any)
	if !ok || len(atts) != 1 {
		t.Fatalf("Attachments = %v, want one", gotBody["Attachments"])
	}
	a := atts[0].(map[string]any)
	if a["Name"] != "photo-1.jpg" || a["ContentType"] != "image/jpeg" || a["ContentID"] != "cid:p1" || a["Content"] != "/9j/2Q==" {
		t.Fatalf("attachment = %v", a)
	}
}
