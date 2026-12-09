package applications

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/email"
)

type failingSendMailer struct{ err error }

func (f failingSendMailer) Send(_ context.Context, _ auth.Email) (string, error) {
	return "", f.err
}

func TestNormalizeSelectedInvoicesInput(t *testing.T) {
	id1 := uuid.New()
	id2 := uuid.New()

	t.Run("rejects empty selection", func(t *testing.T) {
		_, err := normalizeSelectedInvoicesInput(SelectedInvoicesInput{})
		var ie *SelectedInvoicesInputError
		if !errors.As(err, &ie) || ie.Field != "personIds" || ie.Error() == "" {
			t.Fatalf("got err=%v, want SelectedInvoicesInputError on personIds", err)
		}
	})

	t.Run("rejects both personIds and permitIds", func(t *testing.T) {
		_, err := normalizeSelectedInvoicesInput(SelectedInvoicesInput{
			PersonIDs: []uuid.UUID{id1},
			PermitIDs: []uuid.UUID{id2},
		})
		var ie *SelectedInvoicesInputError
		if !errors.As(err, &ie) || ie.Field != "permitIds" {
			t.Fatalf("got err=%v, want SelectedInvoicesInputError on permitIds", err)
		}
	})

	t.Run("rejects nil UUID in selection", func(t *testing.T) {
		_, err := normalizeSelectedInvoicesInput(SelectedInvoicesInput{
			PermitIDs: []uuid.UUID{id1, uuid.Nil},
		})
		var ie *SelectedInvoicesInputError
		if !errors.As(err, &ie) || ie.Field != "permitIds" {
			t.Fatalf("got err=%v, want SelectedInvoicesInputError on permitIds", err)
		}
	})

	t.Run("rejects negative skipSentWithinDays", func(t *testing.T) {
		neg := -1
		_, err := normalizeSelectedInvoicesInput(SelectedInvoicesInput{
			PersonIDs:          []uuid.UUID{id1},
			SkipSentWithinDays: &neg,
		})
		var ie *SelectedInvoicesInputError
		if !errors.As(err, &ie) || ie.Field != "skipSentWithinDays" {
			t.Fatalf("got err=%v, want SelectedInvoicesInputError on skipSentWithinDays", err)
		}
	})

	t.Run("rejects note over 2000 runes", func(t *testing.T) {
		_, err := normalizeSelectedInvoicesInput(SelectedInvoicesInput{
			PersonIDs: []uuid.UUID{id1},
			Note:      strings.Repeat("a", 2001),
		})
		var ie *SelectedInvoicesInputError
		if !errors.As(err, &ie) || ie.Field != "note" {
			t.Fatalf("got err=%v, want SelectedInvoicesInputError on note", err)
		}
	})

	t.Run("deduplicates IDs and applies defaults", func(t *testing.T) {
		got, err := normalizeSelectedInvoicesInput(SelectedInvoicesInput{
			PersonIDs: []uuid.UUID{id1, id2, id1},
			Note:      "Reminder",
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if got.scope != selectedScopePeople || len(got.ids) != 2 || got.ids[0] != id1 || got.ids[1] != id2 {
			t.Fatalf("normalized ids = %+v", got)
		}
		if got.skipDays != 7 || got.override {
			t.Fatalf("defaults = skipDays:%d override:%v", got.skipDays, got.override)
		}
	})

	t.Run("respects permit scope, custom skip days, and override", func(t *testing.T) {
		days := 3
		override := true
		got, err := normalizeSelectedInvoicesInput(SelectedInvoicesInput{
			PermitIDs:            []uuid.UUID{id2, id2},
			SkipSentWithinDays:   &days,
			OverrideResendWindow: &override,
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if got.scope != selectedScopePermits || len(got.ids) != 1 || got.skipDays != 3 || !got.override {
			t.Fatalf("normalized = %+v", got)
		}
	})
}

func TestClassifySelectedInvoices(t *testing.T) {
	now := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)
	recent := now.Add(-24 * time.Hour)
	old := now.Add(-10 * 24 * time.Hour)

	invA1 := uuid.New()
	invA2 := uuid.New()
	invRecent := uuid.New()
	invNoEmail := uuid.New()
	invPaid := uuid.New()
	invZeroOpen := uuid.New()
	invVoid := uuid.New()

	rows := []selectedInvoiceRow{
		{ID: invA1, Status: "open", HolderEmail: "Alice@Example.com", BalanceCents: 10000, LastSentAt: nil},
		// Duplicate invoice row should be deduplicated.
		{ID: invA1, Status: "open", HolderEmail: "Alice@Example.com", BalanceCents: 10000, LastSentAt: nil},
		// Same recipient (case-insensitive) with an older email outside the 7-day window.
		{ID: invA2, Status: "open", HolderEmail: "alice@example.com", BalanceCents: 5000, LastSentAt: &old},
		// Recently emailed within the 7-day window.
		{ID: invRecent, Status: "open", HolderEmail: "bob@example.com", BalanceCents: 7500, LastSentAt: &recent},
		// Missing email.
		{ID: invNoEmail, Status: "open", HolderEmail: "  ", BalanceCents: 2500},
		// Paid & zero-balance open & void.
		{ID: invPaid, Status: "paid", HolderEmail: "carol@example.com", BalanceCents: 0},
		{ID: invZeroOpen, Status: "open", HolderEmail: "dave@example.com", BalanceCents: 0},
		{ID: invVoid, Status: "void", HolderEmail: "eve@example.com", BalanceCents: 0},
	}

	got := classifySelectedInvoices(selectedScopePermits, rows, 7, false, now)
	if got.preview.Scope != selectedScopePermits ||
		got.preview.EligibleCount != 2 ||
		got.preview.UniqueRecipientCount != 1 ||
		got.preview.TotalBalanceCents != 15000 ||
		got.preview.ExcludedMissingEmailCount != 1 ||
		got.preview.ExcludedZeroBalanceCount != 2 ||
		got.preview.ExcludedVoidedCount != 1 ||
		got.preview.SkippedRecentlySentCount != 1 {
		t.Fatalf("preview mismatch: %+v", got.preview)
	}
	if len(got.eligibleIDs) != 2 || got.eligibleIDs[0] != invA1 || got.eligibleIDs[1] != invA2 {
		t.Fatalf("eligibleIDs = %+v", got.eligibleIDs)
	}

	// Overriding the resend window includes invRecent and counts Bob as a second unique recipient.
	overridden := classifySelectedInvoices(selectedScopePermits, rows, 7, true, now)
	if overridden.preview.EligibleCount != 3 ||
		overridden.preview.UniqueRecipientCount != 2 ||
		overridden.preview.TotalBalanceCents != 22500 ||
		overridden.preview.SkippedRecentlySentCount != 0 {
		t.Fatalf("overridden preview mismatch: %+v", overridden.preview)
	}

	// skipDays == 0 also disables the resend window.
	zeroDays := classifySelectedInvoices(selectedScopePermits, rows, 0, false, now)
	if zeroDays.preview.EligibleCount != 3 || zeroDays.preview.SkippedRecentlySentCount != 0 {
		t.Fatalf("zeroDays preview mismatch: %+v", zeroDays.preview)
	}
}

func TestSendMessageInlineDoesNotRecordOnMailerError(t *testing.T) {
	wantErr := errors.New("postmark: status 500")
	// store is nil: if recordSentEmail were called on error, this test would panic.
	s := &Service{mailer: failingSendMailer{err: wantErr}}
	id, err := s.sendMessageInline(
		context.Background(),
		uuid.New(),
		"boater@example.com",
		"Invoice 2026-0001",
		email.Message{Heading: "Invoice", Body: []string{"Due: $10.00"}},
		emailMeta{Kind: "invoice"},
		true,
		nil,
	)
	if !errors.Is(err, wantErr) || id != "" {
		t.Fatalf("want (%q, %v), got (%q, %v)", "", wantErr, id, err)
	}
}
