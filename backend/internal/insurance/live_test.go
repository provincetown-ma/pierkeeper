package insurance

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/arelenglish/harbor_master/backend/internal/config"
)

// TestLiveFixtures reads the real certificates in docs/superpowers/specs/fixtures/coi (ignored
// by git) with the real model. It runs only with HARBOR_CLAUDE_LIVE_TEST=1 and a credential:
// it spends a few cents per file, so it is for a developer's machine, never CI.
// The fixtures hold personal data. The test never logs a field value, only token counts.
func TestLiveFixtures(t *testing.T) {
	if os.Getenv("HARBOR_CLAUDE_LIVE_TEST") != "1" {
		t.Skip("set HARBOR_CLAUDE_LIVE_TEST=1 to read the fixtures with the real model")
	}
	if !config.ClaudeConfigured() {
		t.Skip("no Claude credential in the environment")
	}
	dir := filepath.Join("..", "..", "..", "docs", "superpowers", "specs", "fixtures", "coi")
	cases := []struct {
		file                 string
		policy, hull, expiry string
		liabilityCents       int64
	}{
		{"<certificate>.pdf", "POL0000001", "ABC12345D404", "2026-06-21", 50000000},
		{"<earlier-certificate>.pdf", "POL0000001", "ABC12345D404", "2025-06-10", 50000000},
		{"<id-card>.pdf", "POL0000001", "", "2026-06-21", 0},
	}
	reader := NewClaudeReader(config.Load().AnthropicModel, "", "")
	for _, c := range cases {
		t.Run(c.file, func(t *testing.T) {
			data, err := os.ReadFile(filepath.Join(dir, c.file))
			if err != nil {
				t.Skipf("fixture missing: %v", err)
			}
			modelBytes, _, err := PrepareForModel(context.Background(), data, "application/pdf")
			if err != nil {
				t.Fatal(err)
			}
			raw, usage, err := reader.Read(context.Background(), Input{Bytes: modelBytes, ContentType: "application/pdf"})
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("tokens in=%d out=%d", usage.InputTokens, usage.OutputTokens)
			d := Normalize(raw, time.Now())
			if !d.Readable || d.Fields.PolicyNumber == nil || *d.Fields.PolicyNumber != c.policy {
				t.Fatal("policy number missing or different")
			}
			if d.Fields.ExpiryDate == nil || *d.Fields.ExpiryDate != c.expiry {
				t.Fatal("expiry date missing or different")
			}
			if c.hull != "" && (d.Fields.HullID == nil || *d.Fields.HullID != c.hull) {
				t.Fatal("hull id missing or different")
			}
			if c.liabilityCents > 0 && (d.Fields.LiabilityLimitCents == nil || *d.Fields.LiabilityLimitCents != c.liabilityCents) {
				t.Fatal("liability limit missing or different")
			}
		})
	}
}
