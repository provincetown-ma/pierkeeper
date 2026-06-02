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
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotToken = r.Header.Get("X-Postmark-Server-Token")
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		gotFrom, _ = body["From"].(string)
		gotTo, _ = body["To"].(string)
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{"ErrorCode":0}`))
	}))
	defer srv.Close()

	m := &PostmarkMailer{Token: "tok", From: "no-reply@harbor.app", Endpoint: srv.URL, HTTP: srv.Client()}
	if err := m.Send(context.Background(), Email{To: "x@y.test", Subject: "Hi", TextBody: "body"}); err != nil {
		t.Fatal(err)
	}
	if gotToken != "tok" || gotFrom != "no-reply@harbor.app" || gotTo != "x@y.test" {
		t.Fatalf("unexpected request: token=%s from=%s to=%s", gotToken, gotFrom, gotTo)
	}
}
