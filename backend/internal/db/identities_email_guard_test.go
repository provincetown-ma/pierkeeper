package db_test

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// identityEmailsNullableAllowed lists queries that intentionally return a nullable *string email
// from a LEFT JOIN on identity_emails (for example when the linked record has no owner), or
// queries that write/return identity_emails rows directly.
var identityEmailsNullableAllowed = map[string]string{
	"CreateIdentity":                "returns newly inserted primary email",
	"GetIdentityEmailMatch":         "reads identity_emails directly (email is NOT NULL)",
	"GetMooring":                    "LEFT JOIN: NULL means the mooring has no owner",
	"GetPermitViewByApplicationID":  "LEFT JOIN: nullable holder_email pointer",
	"GetPermitViewByID":             "LEFT JOIN: nullable holder_email pointer",
	"GetPermitViewByNumber":         "LEFT JOIN: nullable holder_email pointer",
	"GetResearchSettings":           "LEFT JOIN: nullable updated_by_email pointer",
	"ListApplicationEvents":         "LEFT JOIN: NULL means a system event",
	"ListApplicationMessages":       "LEFT JOIN: NULL means a system message",
	"ListIdentityEmails":            "reads identity_emails directly (email is NOT NULL)",
	"ListMoorings":                  "LEFT JOIN: NULL means the mooring has no owner; the map shows a pointer",
	"ListPermitsForTenant":          "LEFT JOIN: nullable holder_email pointer",
	"ListPublicMoorings":            "LEFT JOIN: NULL means the mooring has no owner; the map shows a pointer",
	"SetIdentityEmail":              "writes identity_emails; returns no email column",
	"VerifyIdentityEmailByAddress":  "updates identity_emails directly; returns no row",
}

// identitiesEmailRef catches any legacy reference to identities.email or identities.email_verified_at.
var identitiesAliasRe = regexp.MustCompile(`(?i)(?:FROM|JOIN)\s+identities\s+(?:AS\s+)?(\w+)`)
var identityEmailsLeftJoinRe = regexp.MustCompile(`(?i)LEFT\s+JOIN\s+identity_emails\s+(?:AS\s+)?(\w+)`)
var anyEmailColRe = regexp.MustCompile(`(?i)\b(\w+)\.email\b`)
var anyVerifiedColRe = regexp.MustCompile(`(?i)\b(\w+)\.email_verified_at\b`)
var clauseLineRe = regexp.MustCompile(`(?i)^\s*(WHERE|JOIN|LEFT|INNER|ON|GROUP BY|ORDER BY|AND|OR|FROM|HAVING|SET)\b`)

func TestIdentitiesEmailAlwaysCoalesced(t *testing.T) {
	files, err := filepath.Glob("../../queries/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no query files: %v", err)
	}
	var legacy []string
	var uncoalesced []string
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, st := range splitQueries(string(raw)) {
			name, body := st[0], st[1]
			if hasLegacyIdentityEmailRef(body) {
				legacy = append(legacy, filepath.Base(f)+": "+name)
			}
			if _, ok := identityEmailsNullableAllowed[name]; ok {
				continue
			}
			if badIdentityEmailsNullOutput(body) {
				uncoalesced = append(uncoalesced, filepath.Base(f)+": "+name)
			}
		}
	}
	sort.Strings(legacy)
	if len(legacy) > 0 {
		t.Fatalf("these queries still reference dropped identities.email or identities.email_verified_at:\n  %s", strings.Join(legacy, "\n  "))
	}
	sort.Strings(uncoalesced)
	if len(uncoalesced) > 0 {
		t.Fatalf("these queries read LEFT JOIN identity_emails.email without COALESCE(x, '')::text:\n  %s", strings.Join(uncoalesced, "\n  "))
	}
}

func hasLegacyIdentityEmailRef(body string) bool {
	lower := strings.ToLower(body)
	if strings.Contains(lower, "identities.email") {
		return true
	}
	identAliases := map[string]bool{"identities": true}
	for _, m := range identitiesAliasRe.FindAllStringSubmatch(body, -1) {
		alias := strings.ToLower(m[1])
		if alias == "where" || alias == "join" || alias == "left" || alias == "inner" || alias == "on" || alias == "set" || alias == "order" || alias == "group" {
			continue
		}
		identAliases[alias] = true
	}
	for _, m := range anyEmailColRe.FindAllStringSubmatch(body, -1) {
		if identAliases[strings.ToLower(m[1])] {
			return true
		}
	}
	for _, m := range anyVerifiedColRe.FindAllStringSubmatch(body, -1) {
		if identAliases[strings.ToLower(m[1])] {
			return true
		}
	}
	if i := strings.Index(lower, "from identities"); i >= 0 && !strings.Contains(lower, "join") {
		bare := regexp.MustCompile(`(?i)(^|[^\w.])email\b`)
		head := body[:i]
		for _, m := range bare.FindAllStringIndex(head, -1) {
			if strings.HasSuffix(strings.ToLower(strings.TrimSpace(head[:m[0]+1])), " as") {
				continue
			}
			return true
		}
		if regexp.MustCompile(`(?i)(^|[^\w.])email_verified_at\b`).MatchString(body) {
			return true
		}
	}
	return false
}

func badIdentityEmailsNullOutput(body string) bool {
	left := map[string]bool{}
	for _, m := range identityEmailsLeftJoinRe.FindAllStringSubmatch(body, -1) {
		left[strings.ToLower(m[1])] = true
	}
	if len(left) == 0 {
		return false
	}
	for _, line := range strings.Split(body, "\n") {
		if clauseLineRe.MatchString(line) {
			continue
		}
		for _, m := range anyEmailColRe.FindAllStringSubmatchIndex(line, -1) {
			alias := strings.ToLower(line[m[2]:m[3]])
			if !left[alias] {
				continue
			}
			if !insideCoalesce(line, m[0]) {
				return true
			}
		}
	}
	return false
}

// insideCoalesce reports whether position pos sits inside an open COALESCE( call.
func insideCoalesce(s string, pos int) bool {
	head := strings.ToLower(s[:pos])
	i := strings.LastIndex(head, "coalesce(")
	if i < 0 {
		return false
	}
	depth := 0
	for _, r := range head[i:] {
		switch r {
		case '(':
			depth++
		case ')':
			depth--
		}
	}
	return depth > 0
}
