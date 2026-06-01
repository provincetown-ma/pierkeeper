package tenancy

import (
	"context"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

type fakeLookup struct{ byHost map[string]*Tenant }

func (f fakeLookup) TenantForHost(_ context.Context, host string) (*Tenant, error) {
	return f.byHost[host], nil
}

func TestHostResolver(t *testing.T) {
	tA := &Tenant{ID: uuid.New(), Slug: "ptown", Name: "Provincetown"}
	r := NewHostResolver(fakeLookup{byHost: map[string]*Tenant{
		"provincetown.localhost": tA,
	}}, "harbor.app")

	cases := []struct {
		name, host string
		want       *Tenant
	}{
		{"subdomain with port", "provincetown.localhost:5173", tA},
		{"unknown host -> nil", "unknown.localhost", nil},
		{"platform apex -> nil", "harbor.app", nil},
		{"platform apex with port -> nil", "harbor.app:8080", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "http://x/", nil)
			req.Host = c.host
			got, err := r.Resolve(context.Background(), req)
			if err != nil {
				t.Fatalf("err: %v", err)
			}
			if got != c.want {
				t.Fatalf("host %q: got %v want %v", c.host, got, c.want)
			}
		})
	}
}
