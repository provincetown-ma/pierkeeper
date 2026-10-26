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

// WarmAfter waits delay, then makes one cheap call so the access token is fetched before the
// first certificate is read, and logs whether the credential works. With federation the log
// line proves the whole chain at start: the issuer, its JWKS, the rule and the service
// account. It returns the call's error (nil when it works).
func WarmAfter(ctx context.Context, r *ClaudeReader, delay time.Duration, credential Credential) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(delay):
	}
	callCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err := r.Warm(callCtx); err != nil {
		slog.Error("insurance: the Claude credential does not work", "credential", credential, "err", err)
		return err
	}
	slog.Info("insurance: the Claude credential works", "credential", credential)
	return nil
}
