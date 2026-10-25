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

const stagingProxy = "postgres://postgres:secret@altaria.proxy.rlwy.net:32689/harbor?sslmode=disable"

func TestCheckEndpoints(t *testing.T) {
	cases := []struct {
		name, source, target, wantErr string
	}{
		{"railway private target", stagingProxy, "postgres://postgres:pw@harbor-db.railway.internal:5432/harbor", ""},
		{"localhost target", stagingProxy, "postgres://u@localhost:5433/t?sslmode=disable", ""},
		{"loopback target", stagingProxy, "postgres://u@127.0.0.1:5432/t", ""},
		{"same server, other database", "postgres://u@localhost:5433/src", "postgres://u@localhost:5433/dst", ""},
		{"public target", stagingProxy, "postgres://u:pw@altaria.proxy.rlwy.net:40000/harbor", "the target must be"},
		{"lookalike target", stagingProxy, "postgres://u:pw@railway.internal.evil.example:5432/harbor", "the target must be"},
		{"private source", "postgres://u:pw@harbor-db.railway.internal:5432/harbor", "postgres://u@localhost:5432/harbor", "public TCP proxy"},
		{"same database", "postgres://a:x@localhost:5432/harbor", "postgres://b:y@LOCALHOST:5432/harbor", "the same database"},
		{"bad source", "::not a url", "postgres://u@localhost/x", "PREVIEW_SEED_FROM_URL"},
		{"bad target", stagingProxy, "::not a url", "DATABASE_URL"},
	}
	for _, c := range cases {
		_, _, err := checkEndpoints(c.source, c.target)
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

// TestSeedDoesNothingOutsideAPreview: Seed returns without an error and without touching
// any database when the environment is not a PR environment, or no source is set.
func TestSeedDoesNothingOutsideAPreview(t *testing.T) {
	ctx := context.Background()
	// The target is a host that does not resolve: a no-op must not try to connect.
	target := "postgres://u@does-not-exist.railway.internal:5432/harbor"
	for _, env := range []string{"", "staging", "production", "development"} {
		r, err := Seed(ctx, Config{SourceURL: stagingProxy, TargetURL: target, EnvironmentName: env})
		if err != nil || r.Seeded || r.Reason == "" {
			t.Errorf("env %q: Seed = %+v, %v; want a no-op with a reason", env, r, err)
		}
	}
	r, err := Seed(ctx, Config{TargetURL: target, EnvironmentName: "harbor-master-pr-3"})
	if err != nil || r.Seeded || !strings.Contains(r.Reason, "PREVIEW_SEED_FROM_URL") {
		t.Errorf("empty source: Seed = %+v, %v; want a no-op naming PREVIEW_SEED_FROM_URL", r, err)
	}
}

// TestSeedRefusesBadTargets: in a preview, Seed refuses a public target, the source itself,
// and a missing target, before it connects to anything.
func TestSeedRefusesBadTargets(t *testing.T) {
	ctx := context.Background()
	for name, cfg := range map[string]Config{
		"public target":  {SourceURL: stagingProxy, TargetURL: "postgres://u:pw@db.example.com:5432/harbor"},
		"same as source": {SourceURL: stagingProxy, TargetURL: stagingProxy},
		"no target":      {SourceURL: stagingProxy},
	} {
		cfg.EnvironmentName = "harbor-master-pr-9"
		r, err := Seed(ctx, cfg)
		if err == nil || r.Seeded {
			t.Errorf("%s: Seed = %+v, %v; want a refusal", name, r, err)
		}
	}
}

func TestConnArgsTakesThePasswordOut(t *testing.T) {
	dsn, pw, err := connArgs(stagingProxy)
	if err != nil {
		t.Fatal(err)
	}
	if pw != "secret" || strings.Contains(dsn, "secret") || !strings.Contains(dsn, "postgres@altaria.proxy.rlwy.net:32689/harbor") {
		t.Fatalf("connArgs = %q, %q", dsn, pw)
	}
	if _, _, err := connArgs("host=localhost dbname=x"); err == nil {
		t.Fatal("a keyword connection string: want an error")
	}
	dsn, pw, err = connArgs("postgresql://localhost/x")
	if err != nil || pw != "" || dsn != "postgresql://localhost/x" {
		t.Fatalf("no user: connArgs = %q, %q, %v", dsn, pw, err)
	}
}

func TestClientEnvSetsThePassword(t *testing.T) {
	env := strings.Join(clientEnv("pw1"), "\n")
	if !strings.Contains(env, "PGPASSWORD=pw1") || !strings.Contains(env, "client_min_messages=warning") {
		t.Fatalf("clientEnv is missing values")
	}
	if strings.Contains(strings.Join(clientEnv(""), "\n"), "PGPASSWORD=\n") {
		t.Fatal("an empty password must not set PGPASSWORD")
	}
}

func TestHostAndSlugPatterns(t *testing.T) {
	for host, want := range map[string]bool{
		"web-harbor-master-pr-7.up.railway.app": true,
		"pr-7.example.test":                     true,
		"localhost":                             false,
		"a b.example":                           false,
		"x'; drop table t;--.example":           false,
	} {
		if got := hostRe.MatchString(host); got != want {
			t.Errorf("hostRe(%q) = %v, want %v", host, got, want)
		}
	}
	if !slugRe.MatchString("provincetown") || slugRe.MatchString("bad slug") {
		t.Error("slugRe does not match the slug rule")
	}
}

func TestTailBufferKeepsTheEnd(t *testing.T) {
	var b tailBuffer
	b.Write([]byte(strings.Repeat("a", tailMax)))
	b.Write([]byte("END\n"))
	if b.Len() != tailMax || !strings.HasSuffix(b.String(), "END") {
		t.Fatalf("tailBuffer kept %d bytes, ends %q", b.Len(), b.String()[b.Len()-10:])
	}
}
