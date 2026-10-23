package insurance

import (
	"strings"
	"testing"
)

func TestLimitsExceeded(t *testing.T) {
	l := DefaultLimits
	if k := l.Exceeded(4, 10, 100); k != LimitNone {
		t.Fatalf("under every limit: %v", k)
	}
	if k := l.Exceeded(5, 10, 100); k != LimitPersonDay {
		t.Fatalf("5 today: %v", k)
	}
	if k := l.Exceeded(2, 15, 100); k != LimitPersonMonth {
		t.Fatalf("15 this month: %v", k)
	}
	if k := l.Exceeded(0, 0, 200); k != LimitDeployment {
		t.Fatalf("200 for the deployment: %v", k)
	}
	l.PerDeploymentPerDay = 0
	if k := l.Exceeded(0, 0, 1_000_000); k != LimitNone {
		t.Fatalf("0 = no deployment cap: %v", k)
	}
}

func TestLimitMessage(t *testing.T) {
	for k, want := range map[LimitKind]string{
		LimitPersonDay:   "today's limit",
		LimitPersonMonth: "this month's limit",
		LimitDeployment:  "busy today",
	} {
		if m := LimitMessage(k); !strings.Contains(m, want) || !strings.HasSuffix(m, ".") {
			t.Fatalf("%v: %q", k, m)
		}
	}
	if LimitMessage(LimitNone) != "" {
		t.Fatal("no limit, no message")
	}
}
