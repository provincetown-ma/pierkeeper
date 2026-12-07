package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	openapi_types "github.com/oapi-codegen/runtime/types"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

// The handlers of the tracker API keys (#305) check the super user again, and the agent
// handlers refuse to run without a key (the routes are already behind requireTrackerKey). A
// request with no body gets a 400 that says what is missing. A database that fails gives an
// error (a 500), never an answer.
func TestTrackerAgentHandlersGuard(t *testing.T) {
	ctx := context.Background()
	s := &Server{}
	if r, _ := s.ListTrackerApiKeys(ctx, ListTrackerApiKeysRequestObject{}); r != (ListTrackerApiKeys403Response{}) {
		t.Fatalf("list keys with no super user: %T", r)
	}
	if r, _ := s.CreateTrackerApiKey(ctx, CreateTrackerApiKeyRequestObject{}); r != (CreateTrackerApiKey403Response{}) {
		t.Fatalf("create a key with no super user: %T", r)
	}
	if r, _ := s.RevokeTrackerApiKey(ctx, RevokeTrackerApiKeyRequestObject{}); r != (RevokeTrackerApiKey403Response{}) {
		t.Fatalf("revoke a key with no super user: %T", r)
	}
	if _, err := s.AgentListTrackerItems(ctx, AgentListTrackerItemsRequestObject{}); err == nil {
		t.Fatal("agent list without a key: no error")
	}
	if _, err := s.AgentGetTrackerItem(ctx, AgentGetTrackerItemRequestObject{Number: 1}); err == nil {
		t.Fatal("agent read without a key: no error")
	}
	if _, err := s.AgentAddTrackerComment(ctx, AgentAddTrackerCommentRequestObject{Number: 1}); err == nil {
		t.Fatal("agent comment without a key: no error")
	}
	if _, err := s.AgentSetTrackerStatus(ctx, AgentSetTrackerStatusRequestObject{Number: 1}); err == nil {
		t.Fatal("agent status without a key: no error")
	}
	if _, err := s.AgentExportTrackerItems(ctx, AgentExportTrackerItemsRequestObject{}); err == nil {
		t.Fatal("agent export without a key: no error")
	}
	if _, err := s.AgentImportTrackerItems(ctx, AgentImportTrackerItemsRequestObject{}); err == nil {
		t.Fatal("agent import without a key: no error")
	}

	// A database that cannot be reached: nothing listens on port 1.
	pool, err := pgxpool.New(ctx, "postgres://nobody@127.0.0.1:1/none?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	s.SetTracker(tracker.NewService(db.NewStore(pool)))
	sctx := auth.WithIdentity(ctx, &auth.Identity{IdentityID: uuid.New(), Email: "ops@harbor.app", IsPlatformAdmin: true})
	if r, _ := s.CreateTrackerApiKey(sctx, CreateTrackerApiKeyRequestObject{}); r == nil {
		t.Fatal("create a key with no body: no answer")
	} else if e, ok := r.(CreateTrackerApiKey400JSONResponse); !ok || e.Message == "" {
		t.Fatalf("create a key with no body: %#v", r)
	}
	if _, err := s.ListTrackerApiKeys(sctx, ListTrackerApiKeysRequestObject{}); err == nil {
		t.Fatal("list keys with no database: no error")
	}
	if _, err := s.CreateTrackerApiKey(sctx, CreateTrackerApiKeyRequestObject{Body: &CreateTrackerApiKeyJSONRequestBody{Name: "x"}}); err == nil {
		t.Fatal("create a key with no database: no error")
	}
	if _, err := s.RevokeTrackerApiKey(sctx, RevokeTrackerApiKeyRequestObject{Id: openapi_types.UUID(uuid.New())}); err == nil {
		t.Fatal("revoke a key with no database: no error")
	}

	kctx := context.WithValue(ctx, trackerKeyCtx{}, tracker.Actor{KeyID: uuid.New(), Email: "Builder (API key)"})
	if r, _ := s.AgentAddTrackerComment(kctx, AgentAddTrackerCommentRequestObject{Number: 1}); r == nil {
		t.Fatal("agent comment with no body: no answer")
	} else if e, ok := r.(AgentAddTrackerComment400JSONResponse); !ok || e.Message == "" {
		t.Fatalf("agent comment with no body: %#v", r)
	}
	if r, _ := s.AgentSetTrackerStatus(kctx, AgentSetTrackerStatusRequestObject{Number: 1}); r == nil {
		t.Fatal("agent status with no body: no answer")
	} else if e, ok := r.(AgentSetTrackerStatus400JSONResponse); !ok || e.Message == "" {
		t.Fatalf("agent status with no body: %#v", r)
	}
	if _, err := s.AgentListTrackerItems(kctx, AgentListTrackerItemsRequestObject{}); err == nil {
		t.Fatal("agent list with no database: no error")
	}
	if r, _ := s.AgentImportTrackerItems(kctx, AgentImportTrackerItemsRequestObject{}); r == nil {
		t.Fatal("agent import with no body: no answer")
	} else if e, ok := r.(AgentImportTrackerItems400JSONResponse); !ok || e.Message == "" {
		t.Fatalf("agent import with no body: %#v", r)
	}
	if _, err := s.AgentExportTrackerItems(kctx, AgentExportTrackerItemsRequestObject{}); err == nil {
		t.Fatal("agent export with no database: no error")
	}
	if _, err := s.AgentGetTrackerItem(kctx, AgentGetTrackerItemRequestObject{Number: 1}); err == nil {
		t.Fatal("agent read with no database: no error")
	}
	if _, err := s.AgentAddTrackerComment(kctx, AgentAddTrackerCommentRequestObject{Number: 1, Body: &AgentAddTrackerCommentJSONRequestBody{Body: "x"}}); err == nil {
		t.Fatal("agent comment with no database: no error")
	}
	if _, err := s.AgentSetTrackerStatus(kctx, AgentSetTrackerStatusRequestObject{Number: 1, Body: &AgentSetTrackerStatusJSONRequestBody{Status: "ready"}}); err == nil {
		t.Fatal("agent status with no database: no error")
	}

	// The middleware answers 500 with a generic message when it cannot check the key.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/tracker/items", nil)
	req.Header.Set("Authorization", "Bearer pkt_somekey")
	s.requireTrackerKey(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("the request passed") })).ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "127.0.0.1") {
		t.Fatalf("no database: %d %s", rec.Code, rec.Body.String())
	}
}
