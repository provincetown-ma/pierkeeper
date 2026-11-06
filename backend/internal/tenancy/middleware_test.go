package tenancy

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

type errResolver struct{ err error }

func (e errResolver) Resolve(context.Context, *http.Request) (*Tenant, error) { return nil, e.err }

func TestMiddlewareAnswers404JSONForAnUnknownTownAPI(t *testing.T) {
	h := Middleware(errResolver{ErrNoSuchMunicipality}, "")(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("the handler must not run")
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/nowhere/api/v1/tenant", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content type = %q", ct)
	}
	if rec.Body.String() != `{"message":"No such municipality."}` {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestMiddlewareKeeps502ForAnyOtherError(t *testing.T) {
	h := Middleware(errResolver{errors.New("db down")}, "")(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/provincetown/api/v1/map", nil))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d", rec.Code)
	}
}
