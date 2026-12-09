package api

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/authorityfacts"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/tracker"
)

func TestResearchHandlersGuard(t *testing.T) {
	ctx := context.Background()
	s := &Server{}

	if _, err := s.GetResearchQueue(ctx, GetResearchQueueRequestObject{}); err == nil {
		t.Fatal("GetResearchQueue without key: expected error")
	}
	if _, err := s.GetResearchAuthorityFacts(ctx, GetResearchAuthorityFactsRequestObject{Slug: "wellfleet-ma"}); err == nil {
		t.Fatal("GetResearchAuthorityFacts without key: expected error")
	}
	if _, err := s.SubmitResearchAuthorityFacts(ctx, SubmitResearchAuthorityFactsRequestObject{Slug: "wellfleet-ma"}); err == nil {
		t.Fatal("SubmitResearchAuthorityFacts without key: expected error")
	}
	if r, err := s.RequestAuthorityResearchAgain(ctx, RequestAuthorityResearchAgainRequestObject{Slug: "ptown"}); err != nil {
		t.Fatalf("RequestAuthorityResearchAgain without actor: %v", err)
	} else if _, ok := r.(RequestAuthorityResearchAgain401Response); !ok {
		t.Fatalf("RequestAuthorityResearchAgain without actor = %T, want 401", r)
	}
	if r, err := s.ListAuthorityTrackedSources(ctx, ListAuthorityTrackedSourcesRequestObject{Slug: "ptown"}); err != nil {
		t.Fatalf("ListAuthorityTrackedSources without actor: %v", err)
	} else if _, ok := r.(ListAuthorityTrackedSources401Response); !ok {
		t.Fatalf("ListAuthorityTrackedSources without actor = %T, want 401", r)
	}

	pool, err := pgxpool.New(ctx, "postgres://nobody@127.0.0.1:1/none?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store := db.NewStore(pool)
	s.SetTracker(tracker.NewService(store))
	s.authorityFacts = authorityfacts.NewService(store)

	kctx := context.WithValue(ctx, trackerKeyCtx{}, tracker.Actor{KeyID: uuid.New(), Email: "Research bot (API key)"})
	if r, err := s.SubmitResearchAuthorityFacts(kctx, SubmitResearchAuthorityFactsRequestObject{Slug: "wellfleet-ma"}); err != nil {
		t.Fatalf("nil body returned err: %v", err)
	} else if _, ok := r.(SubmitResearchAuthorityFacts400JSONResponse); !ok {
		t.Fatalf("nil body = %T, want 400", r)
	}
	if _, err := s.GetResearchQueue(kctx, GetResearchQueueRequestObject{}); err == nil {
		t.Fatal("GetResearchQueue with unreachable DB: expected error")
	}
	if _, err := s.GetResearchAuthorityFacts(kctx, GetResearchAuthorityFactsRequestObject{Slug: "wellfleet-ma"}); err == nil {
		t.Fatal("GetResearchAuthorityFacts with unreachable DB: expected error")
	}
	if _, err := s.SubmitResearchAuthorityFacts(kctx, SubmitResearchAuthorityFactsRequestObject{
		Slug: "wellfleet-ma",
		Body: &SubmitResearchAuthorityFactsJSONRequestBody{},
	}); err == nil {
		t.Fatal("SubmitResearchAuthorityFacts with unreachable DB: expected error")
	}
}
