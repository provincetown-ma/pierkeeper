package previewdb

import (
	"context"
	"strings"
	"testing"
)

func TestIsPreview(t *testing.T) {
	cases := map[string]bool{
		"":                      false,
		"staging":               false,
		"production":            false,
		"Production":            false,
		"harbor-master-pr-12":   true,
		"Harbor-Master-PR-12":   true,
		"pr-7":                  true,
		"  pr-7  ":              true,
		"preview":               false, // "pr" alone is not enough
		"sprint":                false,
		"harbor-master-staging": false,
		"approval":              false,
	}
	for name, want := range cases {
		if got := IsPreview(name); got != want {
			t.Errorf("IsPreview(%q) = %v, want %v", name, got, want)
		}
	}
}

func TestBanner(t *testing.T) {
	if got := Banner(" harbor-master-pr-12 "); got != "Preview · harbor-master-pr-12" {
		t.Errorf("Banner = %q", got)
	}
}

func TestCheckTarget(t *testing.T) {
	cases := []struct {
		name, target, wantErr string
	}{
		{"railway private", "postgres://postgres:pw@harbor-db.railway.internal:5432/harbor", ""},
		{"localhost", "postgres://u@localhost:5433/t?sslmode=disable", ""},
		{"loopback", "postgres://u@127.0.0.1:5432/t", ""},
		{"public proxy", "postgres://u:secret@altaria.proxy.rlwy.net:40000/harbor", "the target must be"},
		{"lookalike", "postgres://u:secret@railway.internal.evil.example:5432/harbor", "the target must be"},
		{"bad url", "::not a url", "DATABASE_URL"},
	}
	for _, c := range cases {
		err := checkTarget(c.target)
		switch {
		case c.wantErr == "" && err != nil:
			t.Errorf("%s: unexpected error %v", c.name, err)
		case c.wantErr != "" && (err == nil || !strings.Contains(err.Error(), c.wantErr)):
			t.Errorf("%s: error = %v, want one containing %q", c.name, err, c.wantErr)
		}
		if err != nil && strings.Contains(err.Error(), "secret") {
			t.Errorf("%s: the error shows a password: %v", c.name, err)
		}
	}
}

// TestIsStaging: only the staging environment gets the demo municipalities outside a preview.
func TestIsStaging(t *testing.T) {
	for env, want := range map[string]bool{"staging": true, " Staging ": true, "production": false, "": false, "harbor-master-staging": false, "harbor-master-pr-12": false} {
		if got := IsStaging(env); got != want {
			t.Errorf("IsStaging(%q) = %v, want %v", env, got, want)
		}
	}
}

// TestSeedDoesNothingOutsideAPreview: outside a PR environment and staging, Seed returns
// without an error and without connecting to any database.
func TestSeedDoesNothingOutsideAPreview(t *testing.T) {
	// The target does not resolve: a no-op must not try to connect.
	target := "postgres://u@does-not-exist.railway.internal:5432/harbor"
	for _, env := range []string{"", "production", "development"} {
		r, err := Seed(context.Background(), Config{TargetURL: target, EnvironmentName: env})
		if err != nil || r.Seeded || r.Reason == "" {
			t.Errorf("env %q: Seed = %+v, %v; want a no-op with a reason", env, r, err)
		}
	}
}

// TestSeedRefusesBadInput: in a preview, Seed refuses a missing or public target before
// it connects.
func TestSeedRefusesBadInput(t *testing.T) {
	ctx := context.Background()
	if _, err := Seed(ctx, Config{EnvironmentName: "staging"}); err == nil || !strings.Contains(err.Error(), "DATABASE_URL") {
		t.Errorf("staging, empty target: err = %v", err)
	}
	if _, err := Seed(ctx, Config{EnvironmentName: "staging", TargetURL: "postgres://u@db.example.com:5432/harbor"}); err == nil || !strings.Contains(err.Error(), "refusing") {
		t.Errorf("staging, public target: err = %v", err)
	}
	if _, err := Seed(ctx, Config{EnvironmentName: "harbor-master-pr-3"}); err == nil || !strings.Contains(err.Error(), "DATABASE_URL") {
		t.Errorf("empty target: err = %v", err)
	}
	if _, err := Seed(ctx, Config{EnvironmentName: "harbor-master-pr-3",
		TargetURL: "postgres://u:pw@altaria.proxy.rlwy.net:40000/harbor"}); err == nil {
		t.Error("public target: want an error")
	}
}

func TestConfigFromEnvSplitsAdmins(t *testing.T) {
	t.Setenv("PREVIEW_ADMIN_EMAILS", " a@example.test, ,b@example.test ")
	cfg := ConfigFromEnv()
	if len(cfg.AdminEmails) != 2 || cfg.AdminEmails[0] != "a@example.test" || cfg.AdminEmails[1] != "b@example.test" {
		t.Errorf("AdminEmails = %q", cfg.AdminEmails)
	}
}

func TestPlatformHostFor(t *testing.T) {
	cases := []struct{ env, domain, current, want string }{
		{"harbor-master-pr-12", " PR-12.Example.test ", "staging.example", "pr-12.example.test"},
		{"harbor-master-pr-12", "not a host", "staging.example", "staging.example"},
		{"harbor-master-pr-7", "PR-7.Example.Test ", "staging.example", "pr-7.example.test"},
		{"harbor-master-pr-12", "", "staging.example", "staging.example"},
		{"staging", "web.example", "staging.example", "staging.example"},
		{"production", "web.example", "harbormaster.boats", "harbormaster.boats"},
	}
	for _, c := range cases {
		if got := PlatformHostFor(c.env, c.domain, c.current); got != c.want {
			t.Errorf("PlatformHostFor(%q, %q, %q) = %q, want %q", c.env, c.domain, c.current, got, c.want)
		}
	}
}
