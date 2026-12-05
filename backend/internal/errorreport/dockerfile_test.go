package errorreport

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// A RUN line that names a secret build argument makes BuildKit print the secret's value in
// the build log. On December 5, 2026, `RUN SENTRY_AUTH_TOKEN=$SENTRY_AUTH_TOKEN …` did that
// on Railway. An ARG is already in the environment of each RUN, so no RUN line needs it.
func TestDockerfileRunLinesNeverNameASecret(t *testing.T) {
	b, err := os.ReadFile("../../Dockerfile")
	if err != nil {
		t.Fatal(err)
	}
	secret := regexp.MustCompile(`\$\{?(SENTRY_AUTH_TOKEN|[A-Z_]*(SECRET|PASSWORD|TOKEN)[A-Z_]*)\b`)
	inRun := false
	for i, line := range strings.Split(string(b), "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "RUN ") {
			inRun = true
		} else if !inRun || strings.HasPrefix(trimmed, "#") {
			inRun = false
			continue
		}
		if m := secret.FindString(line); m != "" {
			t.Errorf("Dockerfile line %d names the secret %s in a RUN step: %s", i+1, m, trimmed)
		}
		inRun = strings.HasSuffix(trimmed, "\\")
	}
}
