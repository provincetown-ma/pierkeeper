package main

import (
	"context"
	"encoding/base64"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/insurance"
)

func stagingLike() config.Config {
	return config.Config{
		PlatformHost:      "staging.pierkeeper.com",
		WorkloadIssuerURL: "https://staging.harbormaster.boats/oidc",
		ClaudeFederation:  config.ClaudeFederation{RuleID: "fdrl_1", OrganizationID: "org", ServiceAccountID: "svac_1", WorkspaceID: "wrkspc_1"},
	}
}

func token(context.Context) (string, error) { return "a-token", nil }

// A preview inherits staging's federation IDs, but Anthropic refuses its tokens. It must not
// set up the federated reader: each start reported that refusal to Sentry as an error.
func TestPreviewHasNoClaudeFederation(t *testing.T) {
	cfg := stagingLike()
	applyPreview(&cfg, "harbormaster-pr-325", "web-harbormaster-pr-325.up.railway.app")
	if cfg.ClaudeFederation != (config.ClaudeFederation{}) {
		t.Fatalf("federation: %+v", cfg.ClaudeFederation)
	}
	if r, cred := insurance.ChooseReader("m", insurance.Federation(cfg.ClaudeFederation), token, false, ""); r != nil || cred != insurance.CredentialNone {
		t.Fatalf("a preview chose a reader: %v", cred)
	}
	if cfg.PlatformHost != "web-harbormaster-pr-325.up.railway.app" || cfg.WorkloadIssuerURL != "" || !cfg.StorageDeleteDisabled || !cfg.SourceCheckerDisabled || !cfg.GitHubSyncDisabled || cfg.EnvironmentBanner == "" {
		t.Fatalf("preview settings: %+v", cfg)
	}
}

// Staging and production keep their federation and choose the federated reader.
func TestStagingKeepsClaudeFederation(t *testing.T) {
	for _, env := range []string{"staging", "production", ""} {
		cfg := stagingLike()
		applyPreview(&cfg, env, "")
		if r, cred := insurance.ChooseReader("m", insurance.Federation(cfg.ClaudeFederation), token, false, ""); r == nil || cred != insurance.CredentialFederation {
			t.Fatalf("%q: credential %v", env, cred)
		}
		if cfg.PlatformHost != "staging.pierkeeper.com" || cfg.StorageDeleteDisabled || cfg.SourceCheckerDisabled || cfg.GitHubSyncDisabled {
			t.Fatalf("%q changed: %+v", env, cfg)
		}
	}
}

func TestResolveMFAKey(t *testing.T) {
	key, err := resolveMFAKey("", true)
	if err != nil || key != nil {
		t.Fatalf("unset in production: got (%v, %v), want (nil, nil)", key, err)
	}

	key, err = resolveMFAKey("", false)
	if err != nil || len(key) != 32 {
		t.Fatalf("unset in dev: got (len=%d, %v), want (32, nil)", len(key), err)
	}

	valid := base64.StdEncoding.EncodeToString(make([]byte, 32))
	key, err = resolveMFAKey(valid, true)
	if err != nil || len(key) != 32 {
		t.Fatalf("valid key in production: got (len=%d, %v), want (32, nil)", len(key), err)
	}

	if _, err := resolveMFAKey("!!!not-base64!!!", true); err == nil {
		t.Fatal("malformed base64: expected error, got nil")
	}

	short := base64.StdEncoding.EncodeToString([]byte("short"))
	if _, err := resolveMFAKey(short, true); err == nil {
		t.Fatal("short key: expected error, got nil")
	}
}
