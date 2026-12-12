package config

import "testing"

func TestClaudeConfigured(t *testing.T) {
	for _, k := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_FEDERATION_RULE_ID"} {
		t.Setenv(k, "")
	}
	if ClaudeConfigured() {
		t.Fatal("no credential in the environment: want false")
	}
	t.Setenv("ANTHROPIC_FEDERATION_RULE_ID", "fedrule_01")
	if !ClaudeConfigured() {
		t.Fatal("a federation rule is a credential: want true")
	}
	t.Setenv("ANTHROPIC_FEDERATION_RULE_ID", "")
	t.Setenv("ANTHROPIC_API_KEY", "sk-ant-test")
	if !ClaudeConfigured() {
		t.Fatal("an API key is a credential: want true")
	}
	t.Setenv("ANTHROPIC_API_KEY", "")
	t.Setenv("ANTHROPIC_AUTH_TOKEN", "oauth-test")
	if !ClaudeConfigured() {
		t.Fatal("an auth token is a credential: want true")
	}
}

func TestLoadStorageDeleteDisabled(t *testing.T) {
	t.Setenv("STORAGE_DELETE_DISABLED", "")
	if Load().StorageDeleteDisabled {
		t.Fatal("unset: want false")
	}
	t.Setenv("STORAGE_DELETE_DISABLED", "yes")
	if Load().StorageDeleteDisabled {
		t.Fatal("only \"true\" turns deletes off: want false for \"yes\"")
	}
	t.Setenv("STORAGE_DELETE_DISABLED", "true")
	if !Load().StorageDeleteDisabled {
		t.Fatal("\"true\": want true")
	}
}

func TestLoadInsuranceExtraction(t *testing.T) {
	t.Setenv("ANTHROPIC_MODEL", "")
	t.Setenv("INSURANCE_EXTRACTION_DAILY_CAP", "")
	c := Load()
	if c.AnthropicModel != "claude-opus-5-5" || c.InsuranceExtractionDailyCap != 200 {
		t.Fatalf("defaults: %q %d", c.AnthropicModel, c.InsuranceExtractionDailyCap)
	}
	t.Setenv("ANTHROPIC_MODEL", "claude-sonnet-5-5")
	t.Setenv("INSURANCE_EXTRACTION_DAILY_CAP", "0")
	c = Load()
	if c.AnthropicModel != "claude-sonnet-5-5" || c.InsuranceExtractionDailyCap != 0 {
		t.Fatalf("overrides: %q %d", c.AnthropicModel, c.InsuranceExtractionDailyCap)
	}
	t.Setenv("INSURANCE_EXTRACTION_DAILY_CAP", "abc")
	if Load().InsuranceExtractionDailyCap != 200 {
		t.Fatal("a bad number keeps the default")
	}
}

func TestLoadAlerts(t *testing.T) {
	t.Setenv("ALERT_EMAILS", "")
	t.Setenv("RAILWAY_ENVIRONMENT_NAME", "")
	t.Setenv("ENVIRONMENT", "")
	c := Load()
	if len(c.AlertEmails) != 0 || c.AlertEnvironment != "" {
		t.Fatalf("defaults: %v %q", c.AlertEmails, c.AlertEnvironment)
	}
	t.Setenv("ALERT_EMAILS", "ops@example.gov, oncall@example.gov")
	t.Setenv("ENVIRONMENT", "production")
	c = Load()
	if len(c.AlertEmails) != 2 || c.AlertEmails[1] != "oncall@example.gov" || c.AlertEnvironment != "production" {
		t.Fatalf("ENVIRONMENT fallback: %v %q", c.AlertEmails, c.AlertEnvironment)
	}
	t.Setenv("RAILWAY_ENVIRONMENT_NAME", "staging")
	if c = Load(); c.AlertEnvironment != "staging" {
		t.Fatalf("RAILWAY_ENVIRONMENT_NAME wins: %q", c.AlertEnvironment)
	}
}

func TestLoadClaudeFederation(t *testing.T) {
	t.Setenv("ANTHROPIC_FEDERATION_RULE_ID", "fdrl_1")
	t.Setenv("ANTHROPIC_ORGANIZATION_ID", "00000000-0000-0000-0000-000000000000")
	t.Setenv("ANTHROPIC_SERVICE_ACCOUNT_ID", "svac_1")
	t.Setenv("ANTHROPIC_WORKSPACE_ID", "wrkspc_1")
	f := Load().ClaudeFederation
	if f.RuleID != "fdrl_1" || f.OrganizationID == "" || f.ServiceAccountID != "svac_1" || f.WorkspaceID != "wrkspc_1" {
		t.Fatalf("federation %+v", f)
	}
}

func TestClaudeAPIKeyConfigured(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	t.Setenv("ANTHROPIC_AUTH_TOKEN", "")
	if ClaudeAPIKeyConfigured() {
		t.Fatal("no key set")
	}
	t.Setenv("ANTHROPIC_AUTH_TOKEN", "x")
	if !ClaudeAPIKeyConfigured() {
		t.Fatal("an auth token counts")
	}
}

// The issuer URL is the platform host's by default. WORKLOAD_ISSUER_URL replaces it, so a
// deployment whose platform host moved keeps the URL that the Claude Console knows.
func TestIssuerURL(t *testing.T) {
	t.Setenv("PLATFORM_HOST", "pierkeeper.com")
	t.Setenv("WORKLOAD_ISSUER_URL", "")
	if got := Load().IssuerURL(); got != "https://pierkeeper.com/oidc" {
		t.Fatalf("default issuer URL: %q", got)
	}
	t.Setenv("WORKLOAD_ISSUER_URL", " https://harbormaster.boats/oidc/ ")
	if got := Load().IssuerURL(); got != "https://harbormaster.boats/oidc" {
		t.Fatalf("configured issuer URL: %q", got)
	}
	c := Load()
	c.WorkloadIssuerURL = "" // what a PR review environment does
	if got := c.IssuerURL(); got != "https://pierkeeper.com/oidc" {
		t.Fatalf("a cleared issuer URL goes back to the platform host: %q", got)
	}
}

func TestLoadSentry(t *testing.T) {
	t.Setenv("SENTRY_DSN", "")
	t.Setenv("RAILWAY_GIT_COMMIT_SHA", "")
	t.Setenv("RELEASE", "")
	if c := Load(); c.SentryDSN != "" || c.Release != "" {
		t.Fatalf("unset: DSN %q release %q, want empty", c.SentryDSN, c.Release)
	}
	t.Setenv("SENTRY_DSN", "https://key@o1.ingest.us.sentry.io/2")
	t.Setenv("RELEASE", "local-1")
	if c := Load(); c.SentryDSN != "https://key@o1.ingest.us.sentry.io/2" || c.Release != "local-1" {
		t.Fatalf("DSN %q release %q", c.SentryDSN, c.Release)
	}
	t.Setenv("RAILWAY_GIT_COMMIT_SHA", "abc123")
	if c := Load(); c.Release != "abc123" {
		t.Fatalf("Railway's commit comes first: release %q, want abc123", c.Release)
	}
}

func TestLoadFeedbackPerHour(t *testing.T) {
	t.Setenv("FEEDBACK_PER_HOUR", "")
	if Load().FeedbackPerHour != 100 {
		t.Fatal("default: want 100")
	}
	t.Setenv("FEEDBACK_PER_HOUR", "20")
	if Load().FeedbackPerHour != 20 {
		t.Fatal("override: want 20")
	}
}

func TestLoadSourceCheckerDisabled(t *testing.T) {
	t.Setenv("SOURCE_CHECKER_DISABLED", "")
	t.Setenv("DISABLE_SOURCE_CHECKER", "")
	if Load().SourceCheckerDisabled {
		t.Fatal("unset: want false")
	}
	t.Setenv("SOURCE_CHECKER_DISABLED", "true")
	if !Load().SourceCheckerDisabled {
		t.Fatal("SOURCE_CHECKER_DISABLED=true: want true")
	}
	t.Setenv("SOURCE_CHECKER_DISABLED", "")
	t.Setenv("DISABLE_SOURCE_CHECKER", "true")
	if !Load().SourceCheckerDisabled {
		t.Fatal("DISABLE_SOURCE_CHECKER=true: want true")
	}
}

func TestLoadGitHubSyncDisabled(t *testing.T) {
	t.Setenv("GITHUB_SYNC_DISABLED", "")
	if Load().GitHubSyncDisabled {
		t.Fatal("unset: want false")
	}
	t.Setenv("GITHUB_SYNC_DISABLED", "true")
	if !Load().GitHubSyncDisabled {
		t.Fatal("GITHUB_SYNC_DISABLED=true: want true")
	}
}
