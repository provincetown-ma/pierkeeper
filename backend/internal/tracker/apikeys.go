package tracker

// The tracker, part 4 (#305): the API keys of the agents. A super user creates a key and
// revokes it. An agent sends the key to /api/v1/tracker/ to list items, read an item, add a
// comment and change the status. The key gives no other access.

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
)

// KeyPrefix starts each key, so a person and a secret scanner can see what the key is.
const KeyPrefix = "pkt_"

// MaxKeyName is the most characters of the name of a key.
const MaxKeyName = 80

// KeyActorName is the name that the history, the comments and the emails show for a key.
func KeyActorName(name string) string { return name + " (API key)" }

// CreateAPIKey makes a new key. It gives the key one time; the server keeps only its hash.
func (s *Service) CreateAPIKey(ctx context.Context, a Actor, name string) (gen.TrackerApiKey, string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return gen.TrackerApiKey{}, "", bad("name", "Enter a name for the key, for example the name of the agent.")
	}
	if len([]rune(name)) > MaxKeyName {
		return gen.TrackerApiKey{}, "", bad("name", fmt.Sprintf("Write a name of at most %d characters.", MaxKeyName))
	}
	raw, err := auth.NewToken()
	if err != nil {
		return gen.TrackerApiKey{}, "", err
	}
	token := KeyPrefix + raw
	var out gen.TrackerApiKey
	err = s.store.WithTx(ctx, func(q *gen.Queries) error {
		out, err = q.InsertTrackerAPIKey(ctx, gen.InsertTrackerAPIKeyParams{
			Name: name, TokenHash: auth.HashToken(token), Hint: token[len(token)-4:],
			CreatedByIdentityID: pgID(nonNil(a.ID)), CreatedByName: a.Email,
		})
		if err != nil {
			return err
		}
		return audit(ctx, q, a, "tracker.apikey.create", map[string]any{"key": out.ID, "name": name})
	})
	if err != nil {
		return gen.TrackerApiKey{}, "", err
	}
	return out, token, nil
}

// ListAPIKeys gives the keys: the keys that work first, then the revoked keys.
func (s *Service) ListAPIKeys(ctx context.Context) ([]gen.TrackerApiKey, error) {
	return s.store.Queries().ListTrackerAPIKeys(ctx)
}

// RevokeAPIKey stops a key at once. A key that is already revoked stays as it is.
func (s *Service) RevokeAPIKey(ctx context.Context, a Actor, id uuid.UUID) (gen.TrackerApiKey, error) {
	var out gen.TrackerApiKey
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		var err error
		out, err = q.RevokeTrackerAPIKey(ctx, gen.RevokeTrackerAPIKeyParams{ID: id, RevokedByName: &a.Email})
		if errors.Is(err, pgx.ErrNoRows) {
			out, err = q.GetTrackerAPIKey(ctx, id)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			}
			return err
		} else if err != nil {
			return err
		}
		return audit(ctx, q, a, "tracker.apikey.revoke", map[string]any{"key": out.ID, "name": out.Name})
	})
	return out, err
}

// Authenticate gives the actor of a key that works, and records the use. false: no such key,
// or the key is revoked.
func (s *Service) Authenticate(ctx context.Context, token string) (Actor, bool, error) {
	if !strings.HasPrefix(token, KeyPrefix) || len(token) > 200 {
		return Actor{}, false, nil
	}
	k, err := s.store.Queries().UseTrackerAPIKey(ctx, auth.HashToken(token))
	if errors.Is(err, pgx.ErrNoRows) {
		return Actor{}, false, nil
	} else if err != nil {
		return Actor{}, false, err
	}
	return Actor{Email: KeyActorName(k.Name), KeyID: k.ID}, true, nil
}

// AgentList gives the items that match the filter, top first: P1, P2, P3, then no priority,
// and the lowest number first inside one priority. This is the order of "Work a column".
func (s *Service) AgentList(ctx context.Context, f Filter) ([]ListItem, error) {
	rows, err := s.List(ctx, f)
	if err != nil {
		return nil, err
	}
	rank := func(p *string) string {
		if p == nil {
			return "P9"
		}
		return *p
	}
	slices.SortFunc(rows, func(a, b ListItem) int {
		if c := cmp.Compare(rank(a.Priority), rank(b.Priority)); c != 0 {
			return c
		}
		return cmp.Compare(a.Number, b.Number)
	})
	return rows, nil
}

// StatusChange is what an agent changes with a key: the status, and optionally the verified
// mark. DuplicateOf is required for the status duplicate.
type StatusChange struct {
	Status      string
	DuplicateOf *int32
	Verified    *bool
}

// SetStatus changes the status of an item and keeps every other field. It writes the history
// and the audit row like a save of the detail page. For a GitHub item, it moves the column and
// updates the status label on GitHub.
func (s *Service) SetStatus(ctx context.Context, a Actor, number int32, c StatusChange) (Item, error) {
	cur, err := s.store.Queries().GetTrackerItemByNumber(ctx, number)
	if errors.Is(err, pgx.ErrNoRows) {
		return Item{}, ErrNotFound
	} else if err != nil {
		return Item{}, err
	}
	if cur.Source == "github" {
		return s.MoveColumn(ctx, a, number, c.Status)
	}
	u := Update{Status: c.Status, DuplicateOf: c.DuplicateOf, statusOnly: true, keepVerified: c.Verified == nil}
	if c.Status != "duplicate" {
		u.DuplicateOf = nil
	}
	if c.Verified != nil {
		u.Verified = *c.Verified
	}
	return s.Update(ctx, a, number, u)
}
