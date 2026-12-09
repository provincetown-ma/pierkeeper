package authorityfacts_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/authorityfacts"
)

func TestComputeResearchStatusPriority(t *testing.T) {
	now := time.Now().UTC()

	if st, n := authorityfacts.ComputeResearchStatus(2, 1, &now, &now, &now); st != authorityfacts.ResearchStatusNeedsReview || n != 3 {
		t.Fatalf("got (%s, %d), want (needs_review, 3)", st, n)
	}
	if st, n := authorityfacts.ComputeResearchStatus(0, 1, &now, &now, &now); st != authorityfacts.ResearchStatusNeedsReview || n != 1 {
		t.Fatalf("proposed field only: got (%s, %d), want (needs_review, 1)", st, n)
	}
	if st, n := authorityfacts.ComputeResearchStatus(0, 0, &now, &now, &now); st != authorityfacts.ResearchStatusSourceChanged || n != 0 {
		t.Fatalf("source_changed: got (%s, %d), want (source_changed, 0)", st, n)
	}
	if st, n := authorityfacts.ComputeResearchStatus(0, 0, nil, &now, &now); st != authorityfacts.ResearchStatusQueued || n != 0 {
		t.Fatalf("queued: got (%s, %d), want (queued, 0)", st, n)
	}
	if st, n := authorityfacts.ComputeResearchStatus(0, 0, nil, nil, &now); st != authorityfacts.ResearchStatusUpToDate || n != 0 {
		t.Fatalf("up_to_date: got (%s, %d), want (up_to_date, 0)", st, n)
	}
	if st, n := authorityfacts.ComputeResearchStatus(0, 0, nil, nil, nil); st != authorityfacts.ResearchStatusNotResearched || n != 0 {
		t.Fatalf("not_researched: got (%s, %d), want (not_researched, 0)", st, n)
	}
}

func TestAutoApproveInSubmitResearchAndConsoleReview(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	svc, superPool, keyID := setupResearchService(t)
	agentActor := authorityfacts.Actor{Name: "Research bot (API key)", KeyID: keyID}

	var reviewerID uuid.UUID
	if err := superPool.QueryRow(ctx, `
		INSERT INTO identities (email, status, is_platform_admin)
		VALUES ('reviewer-console@harbor.app', 'active', true)
		RETURNING id`).Scan(&reviewerID); err != nil {
		t.Fatalf("seed reviewer: %v", err)
	}
	reviewer := authorityfacts.Actor{ID: reviewerID, Name: "reviewer-console@harbor.app"}

	// Seed an initial approved office.official_website and office.hours fact on Wellfleet so we can verify auto-approve supersedes office.hours.
	if _, err := svc.ManualAddFact(ctx, reviewer, "wellfleet-ma", authorityfacts.ManualAddFactInput{
		FieldKey:  "office.official_website",
		Value:     json.RawMessage(`"https://www.wellfleet-ma.gov"`),
		SourceURL: "https://www.wellfleet-ma.gov/harbor",
	}); err != nil {
		t.Fatalf("ManualAddFact office.official_website: %v", err)
	}
	if _, err := svc.ManualAddFact(ctx, reviewer, "wellfleet-ma", authorityfacts.ManualAddFactInput{
		FieldKey:  "office.hours",
		Value:     json.RawMessage(`"8am-4pm"`),
		SourceURL: "https://www.wellfleet-ma.gov/harbor",
	}); err != nil {
		t.Fatalf("ManualAddFact office.hours: %v", err)
	}

	// Default settings: auto_approve_enabled is false, threshold is 0.9.
	cfg, err := svc.GetResearchSettings(ctx)
	if err != nil {
		t.Fatalf("GetResearchSettings: %v", err)
	}
	if cfg.AutoApproveEnabled || cfg.AutoApproveThreshold != 0.9 {
		t.Fatalf("unexpected default settings: %+v", cfg)
	}

	// Invalid threshold refused with field = autoApproveThreshold.
	if _, err := svc.UpdateResearchSettings(ctx, reviewer, true, 1.2); err == nil {
		t.Fatal("expected error for threshold > 1")
	} else {
		var ref *authorityfacts.Refusal
		if !errors.As(err, &ref) || ref.Field != "autoApproveThreshold" {
			t.Fatalf("bad threshold refusal = %v", err)
		}
	}

	// Enable auto-approve at 0.90.
	cfg, err = svc.UpdateResearchSettings(ctx, reviewer, true, 0.90)
	if err != nil || !cfg.AutoApproveEnabled || cfg.AutoApproveThreshold != 0.90 {
		t.Fatalf("UpdateResearchSettings: %+v err=%v", cfg, err)
	}

	highConf := 0.95
	lowConf := 0.70
	linked := "https://www.wellfleet-ma.gov/harbor"
	sub, err := svc.SubmitResearch(ctx, agentActor, "wellfleet-ma", authorityfacts.ResearchSubmissionInput{
		ProposedFields: []authorityfacts.ProposeFieldInput{
			{
				Key:       "moorings.dinghy_rack",
				Label:     "Dinghy rack fee",
				GroupKey:  authorityfacts.GroupMoorings,
				ValueType: authorityfacts.TypeText,
				IsPublic:  true,
			},
		},
		ProposedFacts: []authorityfacts.ResearchProposedFactInput{
			// Eligible: official + approved field + confidence >= 0.90 -> auto-approved, supersedes 8am-4pm.
			{
				FieldKey:   "office.hours",
				Value:      json.RawMessage(`"8am-4:30pm"`),
				SourceURL:  "https://www.wellfleet-ma.gov/harbor",
				Confidence: &highConf,
			},
			// Eligible: state source + approved field + confidence >= 0.90 -> auto-approved.
			{
				FieldKey:   "links.regulations",
				Value:      json.RawMessage(`"https://www.mass.gov/wellfleet-regs"`),
				SourceURL:  "https://www.mass.gov/wellfleet-regs",
				Confidence: &highConf,
			},
			// Not eligible: vendor_portal despite high confidence -> stays proposed.
			{
				FieldKey:      "transient.booking_link",
				Value:         json.RawMessage(`"https://dockwa.com/wellfleet"`),
				SourceURL:     "https://dockwa.com/wellfleet",
				LinkedFromURL: &linked,
				Confidence:    &highConf,
			},
			// Not eligible: proposed field despite high confidence & official source -> stays proposed.
			{
				FieldKey:   "moorings.dinghy_rack",
				Value:      json.RawMessage(`"$50/season"`),
				SourceURL:  "https://www.wellfleet-ma.gov/harbor",
				Confidence: &highConf,
			},
			// Not eligible: confidence below threshold -> stays proposed.
			{
				FieldKey:   "office.vhf_channels",
				Value:      json.RawMessage(`"Ch 9, 16"`),
				SourceURL:  "https://www.wellfleet-ma.gov/harbor",
				Confidence: &lowConf,
			},
		},
	})
	if err != nil {
		t.Fatalf("SubmitResearch with auto-approve: %v", err)
	}

	if sub.ProposedFacts[0].State != authorityfacts.FactStateApproved || !sub.ProposedFacts[0].AutoApproved {
		t.Fatalf("office.hours should be auto-approved: %+v", sub.ProposedFacts[0])
	}
	if sub.ProposedFacts[1].State != authorityfacts.FactStateApproved || !sub.ProposedFacts[1].AutoApproved {
		t.Fatalf("links.regulations should be auto-approved: %+v", sub.ProposedFacts[1])
	}
	for idx := 2; idx < 5; idx++ {
		if sub.ProposedFacts[idx].State != authorityfacts.FactStateProposed || sub.ProposedFacts[idx].AutoApproved {
			t.Fatalf("fact %d (%s) should stay proposed: %+v", idx, sub.ProposedFacts[idx].FieldKey, sub.ProposedFacts[idx])
		}
	}

	// Approving the fact on the proposed field must return 400 ErrorResponse { field: "fieldKey" }.
	if _, err := svc.DecideFact(ctx, reviewer, "wellfleet-ma", sub.ProposedFacts[3].ID, authorityfacts.DecideFactInput{
		Decision: "approve",
	}); err == nil {
		t.Fatal("expected 400 when approving fact on proposed field")
	} else {
		var ref *authorityfacts.Refusal
		if !errors.As(err, &ref) || ref.Status != 400 || ref.Field != "fieldKey" {
			t.Fatalf("got refusal %v, want 400 field=fieldKey", err)
		}
	}

	// Approve the proposed field, then edit_and_approve the fact.
	if _, err := svc.DecideField(ctx, reviewer, "wellfleet-ma", "moorings.dinghy_rack", "approve", nil); err != nil {
		t.Fatalf("DecideField approve: %v", err)
	}
	editedFact, err := svc.DecideFact(ctx, reviewer, "wellfleet-ma", sub.ProposedFacts[3].ID, authorityfacts.DecideFactInput{
		Decision: "edit_and_approve",
		Value:    json.RawMessage(`"$60/season"`),
	})
	if err != nil {
		t.Fatalf("DecideFact edit_and_approve: %v", err)
	}
	if !editedFact.EditedByReviewer || string(editedFact.Value) != `"$60/season"` {
		t.Fatalf("editedFact = %+v", editedFact)
	}

	// Unpublishing office.hours (which superseded "8am-4pm") must NOT republish "8am-4pm".
	if _, err := svc.DecideFact(ctx, reviewer, "wellfleet-ma", sub.ProposedFacts[0].ID, authorityfacts.DecideFactInput{
		Decision: "reject",
	}); err != nil {
		t.Fatalf("unpublish office.hours: %v", err)
	}
	ws, err := svc.GetConsoleWorkspace(ctx, "wellfleet-ma")
	if err != nil {
		t.Fatalf("GetConsoleWorkspace: %v", err)
	}
	for _, f := range ws.ApprovedFacts {
		if f.Row.FieldKey == "office.hours" {
			t.Fatalf("office.hours unexpectedly republished: %+v", f.Row)
		}
	}

	// Reorder facts inside moorings group.
	m1, err := svc.ManualAddFact(ctx, reviewer, "wellfleet-ma", authorityfacts.ManualAddFactInput{
		FieldKey:  "moorings.how_to_get",
		Value:     json.RawMessage(`"Apply online"`),
		SourceURL: "https://www.wellfleet-ma.gov/harbor",
	})
	if err != nil {
		t.Fatalf("ManualAddFact moorings.how_to_get: %v", err)
	}
	reordered, err := svc.ReorderApprovedFacts(ctx, reviewer, "wellfleet-ma", "moorings", []uuid.UUID{m1.ID, editedFact.ID})
	if err != nil || len(reordered) != 2 || reordered[0].ID != m1.ID || reordered[1].ID != editedFact.ID {
		t.Fatalf("ReorderApprovedFacts = %+v err=%v", reordered, err)
	}

	// Bulk approve remaining eligible facts at 0.65 -> approves office.vhf_channels (0.70), leaves vendor_portal.
	bulk, err := svc.BulkApproveFacts(ctx, reviewer, "wellfleet-ma", &lowConf)
	if err != nil || bulk.ApprovedCount != 1 || bulk.ApprovedFactIDs[0] != sub.ProposedFacts[4].ID {
		t.Fatalf("BulkApproveFacts = %+v err=%v", bulk, err)
	}
}
