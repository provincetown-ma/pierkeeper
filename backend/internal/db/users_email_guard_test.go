package db_test

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// users.email is a copy of identities.email, made once when the town record is created.
// Nothing keeps it current. A query that shows or sends an email must read identities.email
// through users.identity_id. This guard fails when a query in backend/queries reads
// users.email for output. A query that is allowed to read the copy is named below, with the
// reason. Do not add a query only to make this test pass.
var usersEmailAllowed = map[string]string{
	"ListUsers":        "the isolation-test fixture; it proves RLS and shows no email to a person",
	"CreateUser":       "the isolation-test fixture; it writes the copy",
	"CreateMembership": "writes the copy when the town record is created, from the identity",
}

var (
	nameLine   = regexp.MustCompile(`(?m)^-- name: (\w+)`)
	usersAlias = regexp.MustCompile(`(?i)(?:FROM|JOIN)\s+users\s+(?:AS\s+)?(\w+)`)
	bareEmail  = regexp.MustCompile(`(?i)(^|[^\w.])email\b`)
)

func TestNoQueryReadsUsersEmailForOutput(t *testing.T) {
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
			if _, ok := usersEmailAllowed[name]; ok {
				continue
			}
			bad := regexp.MustCompile(`(?i)\busers\.email\b`).MatchString(body)
			for _, m := range usersAlias.FindAllStringSubmatch(body, -1) {
				a := m[1]
				switch strings.ToUpper(a) {
				case "ON", "WHERE", "LEFT", "JOIN", "INNER", "AS", "FOR", "ORDER", "GROUP", "SET":
					continue
				}
				if regexp.MustCompile(`(?i)(^|[^\w.])` + regexp.QuoteMeta(a) + `\.email\b`).MatchString(body) {
					bad = true
				}
			}
			// A statement on users alone, with no identities join, that names a bare email column.
			if !bad && regexp.MustCompile(`(?i)(FROM|INTO|UPDATE)\s+users\b`).MatchString(body) &&
				!strings.Contains(strings.ToLower(body), "identities") && bareEmail.MatchString(body) {
				bad = true
			}
			if bad {
				found = append(found, filepath.Base(f)+": "+name)
			}
		}
	}
	sort.Strings(found)
	if len(found) > 0 {
		t.Fatalf("these queries read users.email for output; read identities.email through users.identity_id:\n  %s", strings.Join(found, "\n  "))
	}
}

// splitQueries returns (name, body without comments) for each "-- name:" block.
func splitQueries(src string) [][2]string {
	idx := nameLine.FindAllStringSubmatchIndex(src, -1)
	var out [][2]string
	for i, m := range idx {
		end := len(src)
		if i+1 < len(idx) {
			end = idx[i+1][0]
		}
		var lines []string
		for _, l := range strings.Split(src[m[1]:end], "\n") {
			if !strings.HasPrefix(strings.TrimSpace(l), "--") {
				lines = append(lines, l)
			}
		}
		out = append(out, [2]string{src[m[2]:m[3]], strings.Join(lines, "\n")})
	}
	return out
}
