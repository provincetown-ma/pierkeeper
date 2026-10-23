package insurance

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// apiServer answers POST /v1/messages with the given JSON body and keeps the request.
func apiServer(t *testing.T, status int, body string) (*httptest.Server, *map[string]any) {
	t.Helper()
	got := map[string]any{}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Errorf("path %s", r.URL.Path)
		}
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &got)
		got["_beta_header"] = r.Header.Get("anthropic-beta") // "" = the GA endpoint, no beta
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(ts.Close)
	return ts, &got
}

const answerJSON = `{"isProofOfInsurance":true,"insuredName":"JANE MARINER","provider":"Harbor Mutual Insurance Company","policyNumber":"POL0000001","effectiveDate":"2025-06-21","expiryDate":"2026-06-21","liabilityLimitDollars":500000,"vesselName":null,"hullId":"ABC12345D404","agentName":"Bay State Agency","agentPhone":"555-010-2883","agentEmail":null,"warnings":[]}`

func message(stop, text string) string {
	t, _ := json.Marshal(text)
	return `{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-5","content":[{"type":"text","text":` + string(t) + `}],"stop_reason":"` + stop + `","stop_sequence":null,"usage":{"input_tokens":9000,"output_tokens":300}}`
}

func TestClaudeReaderRequestAndAnswer(t *testing.T) {
	ts, got := apiServer(t, 200, message("end_turn", answerJSON))
	r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
	raw, usage, err := r.Read(context.Background(), Input{Bytes: []byte("%PDF-1.4 x"), ContentType: "application/pdf"})
	if err != nil {
		t.Fatal(err)
	}
	if !raw.IsProofOfInsurance || *raw.PolicyNumber != "POL0000001" || *raw.LiabilityLimitDollars != 500000 || raw.VesselName != nil {
		t.Fatalf("answer: %+v", raw)
	}
	if usage.InputTokens != 9000 || usage.OutputTokens != 300 {
		t.Fatalf("usage: %+v", usage)
	}
	req := *got
	if req["model"] != "claude-opus-5-5" || req["max_tokens"] != float64(4096) {
		t.Fatalf("model/max_tokens: %v %v", req["model"], req["max_tokens"])
	}
	oc := req["output_config"].(map[string]any)
	if oc["effort"] != "low" {
		t.Fatalf("effort: %v", oc["effort"])
	}
	schema := oc["format"].(map[string]any)["schema"].(map[string]any)
	if schema["additionalProperties"] != false || len(schema["required"].([]any)) != 13 {
		t.Fatalf("schema: %v", schema)
	}
	if _, has := req["thinking"]; has {
		t.Fatal("thinking is left at the model's default")
	}
	if req["_beta_header"] != "" {
		t.Fatalf("no beta header on the GA endpoint, got %q", req["_beta_header"])
	}
	ok := false
	switch s := req["system"].(type) {
	case string:
		ok = strings.Contains(s, "certificate of insurance")
	case []any:
		if len(s) > 0 {
			text, _ := s[0].(map[string]any)["text"].(string)
			ok = strings.Contains(text, "certificate of insurance")
		}
	}
	if !ok {
		t.Fatalf("system prompt: %v", req["system"])
	}
	msgs := req["messages"].([]any)
	content := msgs[0].(map[string]any)["content"].([]any)
	doc := content[0].(map[string]any)
	if doc["type"] != "document" || doc["source"].(map[string]any)["media_type"] != "application/pdf" {
		t.Fatalf("first block is the PDF: %v", doc)
	}
	data, _ := base64.StdEncoding.DecodeString(doc["source"].(map[string]any)["data"].(string))
	if string(data) != "%PDF-1.4 x" {
		t.Fatalf("document data: %q", data)
	}
	if content[1].(map[string]any)["type"] != "text" {
		t.Fatal("then the instruction")
	}
}

func TestClaudeReaderSendsAnImageBlock(t *testing.T) {
	ts, got := apiServer(t, 200, message("end_turn", answerJSON))
	r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
	if _, _, err := r.Read(context.Background(), Input{Bytes: []byte{1, 2}, ContentType: "image/jpeg"}); err != nil {
		t.Fatal(err)
	}
	content := (*got)["messages"].([]any)[0].(map[string]any)["content"].([]any)
	img := content[0].(map[string]any)
	if img["type"] != "image" || img["source"].(map[string]any)["media_type"] != "image/jpeg" {
		t.Fatalf("image block: %v", img)
	}
}

func TestClaudeReaderFailures(t *testing.T) {
	cases := map[string]struct {
		status int
		body   string
	}{
		"cut at max_tokens": {200, message("max_tokens", `{"isProofOfInsurance":true`)},
		"refusal":           {200, message("refusal", "")},
		"not json":          {200, message("end_turn", "I cannot read this.")},
		"api error":         {500, `{"type":"error","error":{"type":"api_error","message":"boom"}}`},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			ts, _ := apiServer(t, c.status, c.body)
			r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
			_, usage, err := r.Read(context.Background(), Input{Bytes: []byte("x"), ContentType: "application/pdf"})
			if !errors.Is(err, ErrUnreadable) {
				t.Fatalf("want ErrUnreadable, got %v", err)
			}
			if name == "api error" && (!strings.Contains(err.Error(), "api error 500") || strings.Contains(err.Error(), "boom")) {
				t.Fatalf("error text: %v", err)
			}
			if (name == "cut at max_tokens" || name == "refusal") && usage.InputTokens != 9000 {
				t.Fatalf("usage: %+v", usage)
			}
		})
	}
}

func TestClaudeReaderImageTypes(t *testing.T) {
	for _, ct := range []string{"image/png", "image/webp"} {
		ts, got := apiServer(t, 200, message("end_turn", answerJSON))
		r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
		if _, _, err := r.Read(context.Background(), Input{Bytes: []byte{1}, ContentType: ct}); err != nil {
			t.Fatal(err)
		}
		img := (*got)["messages"].([]any)[0].(map[string]any)["content"].([]any)[0].(map[string]any)
		if img["source"].(map[string]any)["media_type"] != ct {
			t.Fatalf("%s: %v", ct, img)
		}
	}
}

func TestClaudeReaderRefusesUnknownType(t *testing.T) {
	var n int32
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { atomic.AddInt32(&n, 1) }))
	defer ts.Close()
	r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
	_, _, err := r.Read(context.Background(), Input{Bytes: []byte{1}, ContentType: "image/heic"})
	if !errors.Is(err, ErrUnreadable) || atomic.LoadInt32(&n) != 0 {
		t.Fatalf("err %v, requests %d", err, n)
	}
}

func TestClaudeReaderTimeout(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(300 * time.Millisecond)
	}))
	defer ts.Close()
	r := NewClaudeReader("claude-opus-5-5", ts.URL, "sk-ant-test")
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, _, err := r.Read(ctx, Input{Bytes: []byte("x"), ContentType: "application/pdf"})
	if !errors.Is(err, ErrUnreadable) || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("got %v", err)
	}
}
