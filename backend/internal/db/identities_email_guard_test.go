package db_test

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// identities.email may be NULL (migration 0112). sqlc would then generate a pointer for every
// query that selects it. The convention: a query that returns the email for output writes
// COALESCE(i.email, ”)::text AS email, so the Go type stays string and "empty means none".
// A query named below must see the NULL, with the reason.
var identitiesEmailAllowed = map[string]string{
	"SetIdentityEmail":   "writes the email; it returns no row",
	"ListMoorings":       "LEFT JOIN: NULL means the mooring has no owner; the map shows a pointer",
	"ListPublicMoorings": "LEFT JOIN: NULL means the mooring has no owner; the map shows a pointer",
}

// A select of the column as output: "i.email" or "identities.email" or a bare "email" in a
// statement on identities, not inside COALESCE( ... ) and not part of email_verified_at.
var emailRef = regexp.MustCompile(`(?i)\b(i|ai|xi|oi|ui|hi|ident|identities)\.email\b`)

// An identity reached by LEFT JOIN is already nullable: sqlc generates a pointer for it and the
// Go code reads NULL as "no one". These queries keep the raw column.
var leftJoinIdentity = regexp.MustCompile(`(?i)LEFT\s+JOIN\s+identities\s+(?:AS\s+)?(\w+)`)

func TestIdentitiesEmailAlwaysCoalesced(t *testing.T) {
	files, err := filepath.Glob("../../queries/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no query files: %v", err)
	}
	var found []string
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, st := range splitQueries(string(raw)) {
			name, body := st[0], st[1]
			if _, ok := identitiesEmailAllowed[name]; ok {
				continue
			}
			if badIdentityEmail(body) {
				found = append(found, filepath.Base(f)+": "+name)
			}
		}
	}
	sort.Strings(found)
	if len(found) > 0 {
		t.Fatalf("these queries read identities.email without COALESCE(x, '')::text; the column may be NULL:\n  %s", strings.Join(found, "\n  "))
	}
}

// badIdentityEmail reports whether the query body names an identities email column in an output
// position outside a COALESCE(...) call. A line that starts a WHERE, JOIN, ON, GROUP BY, ORDER BY,
// AND, OR, FROM or HAVING clause does not output the column, so it passes. A statement on
// identities alone, with no join, is checked for a bare "email" in the part before FROM.
func badIdentityEmail(body string) bool {
	clause := regexp.MustCompile(`(?i)^\s*(WHERE|JOIN|LEFT|INNER|ON|GROUP BY|ORDER BY|AND|OR|FROM|HAVING|SET)\b`)
	left := map[string]bool{}
	for _, m := range leftJoinIdentity.FindAllStringSubmatch(body, -1) {
		left[strings.ToLower(m[1])] = true
	}
	for _, line := range strings.Split(body, "\n") {
		if clause.MatchString(line) {
			continue
		}
		for _, m := range emailRef.FindAllStringSubmatchIndex(line, -1) {
			if left[strings.ToLower(line[m[2]:m[3]])] {
				continue
			}
			if !insideCoalesce(line, m[0]) {
				return true
			}
		}
	}
	lower := strings.ToLower(body)
	if i := strings.Index(lower, "from identities"); i >= 0 && !strings.Contains(lower, "join") {
		// A bare column: not part of "AS email", not after a dot, not in email_verified_at.
		bare := regexp.MustCompile(`(?i)(^|[^\w.])email\b`)
		head := body[:i]
		for _, m := range bare.FindAllStringIndex(head, -1) {
			if strings.HasSuffix(strings.ToLower(strings.TrimSpace(head[:m[0]+1])), " as") {
				continue
			}
			if !insideCoalesce(head, m[1]-1) {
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
