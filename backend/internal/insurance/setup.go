package insurance

import (
	"context"
	"log/slog"
	"time"

	"github.com/anthropics/anthropic-sdk-go/option"
)

// Federation holds the IDs of a Claude workload identity federation rule (non-secret).
type Federation struct {
	RuleID           string
	OrganizationID   string
	ServiceAccountID string
	WorkspaceID      string
}

// Complete reports whether the rule, the organization and the service account are all set.
func (f Federation) Complete() bool {
	return f.RuleID != "" && f.OrganizationID != "" && f.ServiceAccountID != ""
}

// Credential says which Claude credential the reader uses.
type Credential string

const (
	CredentialFederation Credential = "federation" // the server's own identity token; no key
	CredentialAPIKey     Credential = "api_key"    // ANTHROPIC_API_KEY (fallback; it expires)
	CredentialNone       Credential = "none"       // certificate reading is off
)

// ChooseReader picks the Claude credential: federation when its IDs are complete and the
// server's issuer runs (identityToken non-nil), else the API key the SDK finds in the
// environment (apiKeyConfigured), else none. baseURL is for tests only.
func ChooseReader(model string, fed Federation, identityToken option.IdentityTokenFunc, apiKeyConfigured bool, baseURL string) (*ClaudeReader, Credential) {
	if fed.Complete() && identityToken != nil {
		return NewFederatedClaudeReader(model, identityToken, option.FederationOptions{
			FederationRuleID: fed.RuleID,
			OrganizationID:   fed.OrganizationID,
			ServiceAccountID: fed.ServiceAccountID,
			WorkspaceID:      fed.WorkspaceID,
		}, baseURL), CredentialFederation
	}
	if apiKeyConfigured {
		return NewClaudeReader(model, baseURL, ""), CredentialAPIKey
	}
	return nil, CredentialNone
}

// Warm-up retries. Anthropic downloads the issuer's key list only when a token names a key
// id it does not know, and it refuses that first exchange (jwks_unavailable). So after every
// new signing key the first exchange fails and one a few seconds later works.
var (
	warmAttempts = 4
	warmRetry    = 20 * time.Second
)

// WarmAfter waits delay, then makes one cheap call so the access token is fetched before the
// first certificate is read, and logs whether the credential works. A failed call is tried
// again (warmAttempts in all, warmRetry apart). With federation the log line proves the whole
// chain: the issuer, its JWKS, the rule and the service account. It returns the last error
// (nil when it works).
func WarmAfter(ctx context.Context, r *ClaudeReader, delay time.Duration, credential Credential) error {
	wait := delay
	var err error
	for attempt := 1; attempt <= warmAttempts; attempt++ {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
		callCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		err = r.Warm(callCtx)
		cancel()
		if err == nil {
			slog.Info("insurance: the Claude credential works", "credential", credential, "attempt", attempt)
			return nil
		}
		slog.Warn("insurance: the Claude credential check failed", "credential", credential, "attempt", attempt, "err", err)
		wait = warmRetry
	}
	slog.Error("insurance: the Claude credential does not work", "credential", credential, "err", err)
	return err
}

// RewarmOnNewKey returns the function the issuer calls after it rotates its key. It builds a
// fresh federated reader (the old one holds a cached access token and would not exchange) and
// warms it after delay, so Anthropic learns the new key before a certificate read needs it.
// baseURL is for tests only.
func RewarmOnNewKey(ctx context.Context, model string, fed Federation, identityToken option.IdentityTokenFunc, delay time.Duration, baseURL string) func() {
	return func() {
		r, cred := ChooseReader(model, fed, identityToken, false, baseURL)
		if r == nil {
			return
		}
		go func() { _ = WarmAfter(ctx, r, delay, cred) }()
	}
}
