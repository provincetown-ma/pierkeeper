package inventory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/fields"
)

// MaxBulkUnits is the most units one bulk add creates.
const MaxBulkUnits = 500

// NodeInput is a new group or unit under a parent group.
type NodeInput struct {
	ParentID uuid.UUID
	Kind     string
	Name     string
	GeomJSON string // "" = no shape
	Traits   map[string]any
}

// BulkInput adds Count units named Prefix+Start, Prefix+(Start+1), … under a group.
type BulkInput struct {
	ParentID uuid.UUID
	Prefix   string
	Start    int
	Count    int
	Traits   map[string]any
}

// UpdateInput changes a node. A nil field stays as it is. ParentID moves the node.
type UpdateInput struct {
	Name      *string
	Position  *int
	GeomJSON  *string
	ClearGeom bool
	Traits    *map[string]any
	Active    *bool
	ParentID  *uuid.UUID
}

// TraitDefInput is one trait in a root's schema. Its position is its place in the list.
type TraitDefInput struct {
	Key       string   `json:"key"`
	Label     string   `json:"label"`
	FieldType string   `json:"fieldType"`
	Options   []string `json:"options"`
}

var traitKeyRe = regexp.MustCompile(`^[a-z0-9_]+$`)

// CreateRoot adds a new top-level group (a new tree).
func (s *Service) CreateRoot(ctx context.Context, tid uuid.UUID, actor Actor, name string) (Node, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return Node{}, invalid("name", "Enter a name.")
	}
	var out Node
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		pos, err := q.MaxInventoryChildPosition(ctx, pgtype.UUID{})
		if err != nil {
			return err
		}
		id := uuid.New()
		if err := q.InsertInventoryNode(ctx, gen.InsertInventoryNodeParams{
			ID: id, TenantID: tid, RootID: id, Path: []uuid.UUID{id}, Kind: KindGroup,
			Name: name, Position: pos + 1, Active: true, Traits: []byte("{}"),
		}); err != nil {
			return err
		}
		if err := audit(ctx, q, tid, actor, "inventory.root.create", map[string]any{"id": id, "name": name}); err != nil {
			return err
		}
		out, err = nodeWithCounts(ctx, q, id)
		return err
	})
	return out, err
}

// CreateNode adds one group or unit under a parent group, last among its siblings.
func (s *Service) CreateNode(ctx context.Context, tid uuid.UUID, actor Actor, in NodeInput) (Node, error) {
	in.Name = strings.TrimSpace(in.Name)
	if in.Kind != KindGroup && in.Kind != KindUnit {
		return Node{}, invalid("kind", "Choose a group or a unit.")
	}
	if in.Name == "" {
		return Node{}, invalid("name", "Enter a name.")
	}
	if err := checkGeom(in.GeomJSON); err != nil {
		return Node{}, err
	}
	if in.Kind == KindGroup && len(in.Traits) > 0 {
		return Node{}, invalid("traits", "Only units carry traits.")
	}
	var out Node
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		parent, err := loadParent(ctx, q, in.ParentID)
		if err != nil {
			return err
		}
		traits, err := checkTraits(ctx, q, parent.RootID, in.Traits)
		if err != nil {
			return err
		}
		pos, err := q.MaxInventoryChildPosition(ctx, pgtype.UUID{Bytes: parent.ID, Valid: true})
		if err != nil {
			return err
		}
		id := uuid.New()
		if err := q.InsertInventoryNode(ctx, gen.InsertInventoryNodeParams{
			ID: id, TenantID: tid, ParentID: pgtype.UUID{Bytes: parent.ID, Valid: true}, RootID: parent.RootID,
			Path: append(slices.Clone(parent.Path), id), Kind: in.Kind, Name: in.Name,
			Position: pos + 1, Active: true, Geom: in.GeomJSON, Traits: traits,
		}); err != nil {
			return err
		}
		if err := audit(ctx, q, tid, actor, "inventory.node.create", map[string]any{
			"id": id, "parentId": in.ParentID, "kind": in.Kind, "name": in.Name, "traits": in.Traits, "hasGeom": in.GeomJSON != "",
		}); err != nil {
			return err
		}
		out, err = nodeWithCounts(ctx, q, id)
		return err
	})
	return out, err
}

// BulkCreateUnits adds Count units under a group, numbered from Start.
func (s *Service) BulkCreateUnits(ctx context.Context, tid uuid.UUID, actor Actor, in BulkInput) ([]Node, error) {
	if in.Count < 1 || in.Count > MaxBulkUnits {
		return nil, invalid("count", fmt.Sprintf("Add between 1 and %d units at a time.", MaxBulkUnits))
	}
	if in.Start < 0 {
		return nil, invalid("start", "Start at 0 or more.")
	}
	var out []Node
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		parent, err := loadParent(ctx, q, in.ParentID)
		if err != nil {
			return err
		}
		traits, err := checkTraits(ctx, q, parent.RootID, in.Traits)
		if err != nil {
			return err
		}
		pos, err := q.MaxInventoryChildPosition(ctx, pgtype.UUID{Bytes: parent.ID, Valid: true})
		if err != nil {
			return err
		}
		ids := make([]uuid.UUID, 0, in.Count)
		for i := 0; i < in.Count; i++ {
			id := uuid.New()
			if err := q.InsertInventoryNode(ctx, gen.InsertInventoryNodeParams{
				ID: id, TenantID: tid, ParentID: pgtype.UUID{Bytes: parent.ID, Valid: true}, RootID: parent.RootID,
				Path: append(slices.Clone(parent.Path), id), Kind: KindUnit,
				Name:     in.Prefix + strconv.Itoa(in.Start+i),
				Position: pos + 1 + int32(i), Active: true, Traits: traits,
			}); err != nil {
				return err
			}
			ids = append(ids, id)
		}
		if err := audit(ctx, q, tid, actor, "inventory.node.bulk", map[string]any{
			"parentId": in.ParentID, "prefix": in.Prefix, "start": in.Start, "count": in.Count, "traits": in.Traits,
		}); err != nil {
			return err
		}
		out, err = pick(ctx, q, parent.RootID, ids)
		return err
	})
	return out, err
}

// Duplicate copies a node and its whole subtree with new ids: names, traits, shapes and
// retired flags, but no permits. The copy goes right after the source among its siblings.
// A copy of a root is a new tree with a copy of the trait schema.
func (s *Service) Duplicate(ctx context.Context, tid uuid.UUID, actor Actor, nodeID uuid.UUID, newName string) (Node, error) {
	newName = strings.TrimSpace(newName)
	if newName == "" {
		return Node{}, invalid("name", "Enter a name for the copy.")
	}
	var out Node
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		src, err := q.GetInventoryNode(ctx, nodeID)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		sub, err := q.ListInventorySubtree(ctx, nodeID)
		if err != nil {
			return err
		}
		if err := q.ShiftInventorySiblings(ctx, gen.ShiftInventorySiblingsParams{ParentID: src.ParentID, FromPosition: src.Position + 1}); err != nil {
			return err
		}
		isRoot := !src.ParentID.Valid
		newIDs := make(map[uuid.UUID]uuid.UUID, len(sub))
		for _, n := range sub {
			newIDs[n.ID] = uuid.New()
		}
		prefix := src.Path[:len(src.Path)-1] // the source's ancestors (empty for a root)
		rootID := src.RootID
		if isRoot {
			rootID = newIDs[src.ID]
		}
		for _, n := range sub {
			path := slices.Clone(prefix)
			for _, id := range n.Path[len(prefix):] {
				path = append(path, newIDs[id])
			}
			parent := n.ParentID
			if mapped, ok := newIDs[uuid.UUID(n.ParentID.Bytes)]; ok && n.ID != src.ID {
				parent = pgtype.UUID{Bytes: mapped, Valid: true}
			}
			name, pos := n.Name, n.Position
			if n.ID == src.ID {
				name, pos = newName, src.Position+1
			}
			if err := q.InsertInventoryNode(ctx, gen.InsertInventoryNodeParams{
				ID: newIDs[n.ID], TenantID: tid, ParentID: parent, RootID: rootID, Path: path,
				Kind: n.Kind, Name: name, Position: pos, Active: n.Active, Geom: n.GeomJson, Traits: n.Traits,
			}); err != nil {
				return err
			}
		}
		if isRoot {
			defs, err := q.ListInventoryTraitDefs(ctx, pgtype.UUID{Bytes: src.ID, Valid: true})
			if err != nil {
				return err
			}
			for _, d := range defs {
				if err := q.InsertInventoryTraitDef(ctx, gen.InsertInventoryTraitDefParams{
					TenantID: tid, RootID: rootID, Key: d.Key, Label: d.Label, FieldType: d.FieldType, Options: d.Options, Position: d.Position,
				}); err != nil {
					return err
				}
			}
		}
		if err := audit(ctx, q, tid, actor, "inventory.node.duplicate", map[string]any{
			"sourceId": nodeID, "id": newIDs[src.ID], "name": newName, "nodes": len(sub),
		}); err != nil {
			return err
		}
		out, err = nodeWithCounts(ctx, q, newIDs[src.ID])
		return err
	})
	return out, err
}

// UpdateNode renames, reorders, reshapes, retires/restores, changes traits, or moves a node.
// Retiring a group retires everything under it (the sell queries check every ancestor), and
// restoring it brings back what was not retired on its own. A permit on a retired unit stays
// valid.
func (s *Service) UpdateNode(ctx context.Context, tid uuid.UUID, actor Actor, id uuid.UUID, in UpdateInput) (Node, error) {
	if in.Name != nil {
		n := strings.TrimSpace(*in.Name)
		if n == "" {
			return Node{}, invalid("name", "Enter a name.")
		}
		in.Name = &n
	}
	if in.GeomJSON != nil && !in.ClearGeom {
		if *in.GeomJSON == "" {
			in.GeomJSON = nil
		} else if err := checkGeom(*in.GeomJSON); err != nil {
			return Node{}, err
		}
	}
	var out Node
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		cur, err := q.GetInventoryNode(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		rootID := cur.RootID
		position := in.Position

		// A move: checked first, because the traits below are checked against the new root.
		if in.ParentID != nil && (!cur.ParentID.Valid || uuid.UUID(cur.ParentID.Bytes) != *in.ParentID) {
			if !cur.ParentID.Valid {
				return invalid("parentId", "A top-level place cannot move. Move the places inside it instead.")
			}
			np, err := q.GetInventoryNode(ctx, *in.ParentID)
			if errors.Is(err, pgx.ErrNoRows) {
				return invalid("parentId", "The new parent place does not exist.")
			}
			if err != nil {
				return err
			}
			if np.Kind != KindGroup {
				return invalid("parentId", "Units cannot contain other places.")
			}
			if slices.Contains(np.Path, cur.ID) {
				return invalid("parentId", "A place cannot move inside itself.")
			}
			if np.RootID != cur.RootID {
				if err := checkSubtreeTraits(ctx, q, cur.ID, np.RootID, in.Traits); err != nil {
					return err
				}
			}
			if err := q.MoveInventorySubtree(ctx, gen.MoveInventorySubtreeParams{
				NewParentPath: np.Path, NodeID: cur.ID, NewRootID: np.RootID, NewParentID: np.ID,
			}); err != nil {
				return err
			}
			rootID = np.RootID
			if position == nil {
				max, err := q.MaxInventoryChildPosition(ctx, pgtype.UUID{Bytes: np.ID, Valid: true})
				if err != nil {
					return err
				}
				p := int(max) + 1
				position = &p
			}
		}

		var traits []byte
		if in.Traits != nil {
			if cur.Kind != KindUnit && len(*in.Traits) > 0 {
				return invalid("traits", "Only units carry traits.")
			}
			if traits, err = checkTraits(ctx, q, rootID, *in.Traits); err != nil {
				return err
			}
		}
		if in.Active != nil && *in.Active && !cur.Active {
			parentRetired, err := hasRetiredAncestor(ctx, q, id)
			if err != nil {
				return err
			}
			if parentRetired {
				return invalid("active", "Restore its parent first.")
			}
		}
		var pos *int32
		if position != nil {
			p := int32(*position)
			pos = &p
		}
		if err := q.UpdateInventoryNode(ctx, gen.UpdateInventoryNodeParams{
			ID: id, Name: in.Name, Position: pos, Active: in.Active, Traits: traits,
			ClearGeom: in.ClearGeom, Geom: in.GeomJSON,
		}); err != nil {
			return err
		}
		detail := map[string]any{"id": id, "name": in.Name, "position": in.Position, "active": in.Active,
			"traits": in.Traits, "parentId": in.ParentID, "clearGeom": in.ClearGeom, "geomChanged": in.GeomJSON != nil}
		if err := audit(ctx, q, tid, actor, "inventory.node.update", detail); err != nil {
			return err
		}
		out, err = nodeWithCounts(ctx, q, id)
		return err
	})
	return out, err
}

// DeleteNode deletes a node and its subtree. It refuses (ErrInUse) when a permit or an
// application names a unit in it, or a permit type links to a node in it.
func (s *Service) DeleteNode(ctx context.Context, tid uuid.UUID, actor Actor, id uuid.UUID) error {
	return s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		cur, err := q.GetInventoryNode(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		used, err := q.InventorySubtreeInUse(ctx, id)
		if err != nil {
			return err
		}
		if used {
			return ErrInUse
		}
		n, err := q.DeleteInventorySubtree(ctx, id)
		if err != nil {
			return err
		}
		return audit(ctx, q, tid, actor, "inventory.node.delete", map[string]any{"id": id, "name": cur.Name, "nodes": n})
	})
}

// SaveTraitDefs replaces a root's trait schema. Keys are lowercase letters, digits and "_".
// Removing a key that a unit still carries refuses with ErrTraitInUse; a schema that an
// existing unit value does not fit refuses with a 400.
func (s *Service) SaveTraitDefs(ctx context.Context, tid uuid.UUID, actor Actor, rootID uuid.UUID, defs []TraitDefInput) (Tree, error) {
	seen := map[string]bool{}
	for i := range defs {
		d := &defs[i]
		d.Key, d.Label = strings.TrimSpace(d.Key), strings.TrimSpace(d.Label)
		switch {
		case !traitKeyRe.MatchString(d.Key):
			return Tree{}, invalid("traitDefs", fmt.Sprintf("The key %q must use lowercase letters, digits and \"_\" only.", d.Key))
		case seen[d.Key]:
			return Tree{}, invalid("traitDefs", fmt.Sprintf("The key %q is used twice.", d.Key))
		case d.Label == "":
			return Tree{}, invalid("traitDefs", fmt.Sprintf("Enter a label for the trait %q.", d.Key))
		case !slices.Contains([]string{"text", "number", "select", "boolean"}, d.FieldType):
			return Tree{}, invalid("traitDefs", fmt.Sprintf("Choose a type for the trait %q.", d.Label))
		case d.FieldType == "select" && len(d.Options) == 0:
			return Tree{}, invalid("traitDefs", fmt.Sprintf("Add at least one choice for the trait %q.", d.Label))
		}
		seen[d.Key] = true
		if d.FieldType != "select" {
			d.Options = nil
		}
	}
	var out Tree
	err := s.store.WithTenantTx(ctx, tid, func(q *gen.Queries) error {
		root, err := q.GetInventoryNode(ctx, rootID)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && root.ParentID.Valid) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		old, err := loadTraitDefs(ctx, q, &rootID)
		if err != nil {
			return err
		}
		for _, o := range old {
			if seen[o.Key] {
				continue
			}
			inUse, err := q.InventoryTraitKeyInUse(ctx, gen.InventoryTraitKeyInUseParams{RootID: rootID, Key: o.Key})
			if err != nil {
				return err
			}
			if inUse {
				return &FieldError{Field: "traitDefs", Err: ErrTraitInUse,
					Message: fmt.Sprintf("Units still use the trait %q. Clear it from them first.", o.Label)}
			}
		}
		if err := q.DeleteInventoryTraitDefs(ctx, rootID); err != nil {
			return err
		}
		for i, d := range defs {
			opts, _ := json.Marshal(nonNil(d.Options))
			if err := q.InsertInventoryTraitDef(ctx, gen.InsertInventoryTraitDefParams{
				TenantID: tid, RootID: rootID, Key: d.Key, Label: d.Label, FieldType: d.FieldType, Options: opts, Position: int32(i),
			}); err != nil {
				return err
			}
		}
		// The units' values must still fit (a changed type or a dropped choice).
		if err := checkSubtreeTraits(ctx, q, rootID, rootID, nil); err != nil {
			var fe *FieldError
			if errors.As(err, &fe) {
				return invalid("traitDefs", "Some units have values that do not fit the new traits. Change them first.")
			}
			return err
		}
		if err := audit(ctx, q, tid, actor, "inventory.traits.save", map[string]any{"rootId": rootID, "traitDefs": defs}); err != nil {
			return err
		}
		out, err = treeTx(ctx, q, rootID, true)
		return err
	})
	return out, err
}

// --- helpers -------------------------------------------------------------------------

// loadParent reads the parent of a new node; it must exist and be a group.
func loadParent(ctx context.Context, q *gen.Queries, id uuid.UUID) (gen.GetInventoryNodeRow, error) {
	p, err := q.GetInventoryNode(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, invalid("parentId", "The parent place does not exist.")
	}
	if err != nil {
		return p, err
	}
	if p.Kind != KindGroup {
		return p, invalid("parentId", "Units cannot contain other places.")
	}
	return p, nil
}

// checkTraits validates trait values against a root's schema and returns them as JSON.
func checkTraits(ctx context.Context, q *gen.Queries, rootID uuid.UUID, values map[string]any) ([]byte, error) {
	defs, err := loadTraitDefs(ctx, q, &rootID)
	if err != nil {
		return nil, err
	}
	if err := validateTraits(defs, values); err != nil {
		return nil, err
	}
	if values == nil {
		values = map[string]any{}
	}
	return json.Marshal(values)
}

// validateTraits refuses an unknown key or a value of the wrong type. No trait is required.
func validateTraits(defs []TraitDef, values map[string]any) error {
	known := map[string]bool{}
	fds := make([]fields.FieldDef, 0, len(defs))
	for _, d := range defs {
		known[d.Key] = true
		fds = append(fds, fields.FieldDef{ID: d.Key, Type: d.FieldType, Options: d.Options})
	}
	for k := range values {
		if !known[k] {
			return invalid("traits", fmt.Sprintf("Unknown trait: %s.", k))
		}
	}
	if err := fields.ValidateFieldValues(fds, values); err != nil {
		return invalid("traits", fmtTraitError(err))
	}
	return nil
}

// checkSubtreeTraits checks every unit under nodeID against rootID's schema. override, when
// set, replaces the values of nodeID itself (a move that also sets its traits).
func checkSubtreeTraits(ctx context.Context, q *gen.Queries, nodeID, rootID uuid.UUID, override *map[string]any) error {
	defs, err := loadTraitDefs(ctx, q, &rootID)
	if err != nil {
		return err
	}
	sub, err := q.ListInventorySubtree(ctx, nodeID)
	if err != nil {
		return err
	}
	for _, n := range sub {
		values := decodeTraits(n.Traits)
		if n.ID == nodeID && override != nil {
			values = *override
		}
		if err := validateTraits(defs, values); err != nil {
			return invalid("parentId", fmt.Sprintf("The traits of %q do not fit the new place. Change them first.", n.Name))
		}
	}
	return nil
}

// hasRetiredAncestor reports whether any ancestor of the node (not the node) is retired.
func hasRetiredAncestor(ctx context.Context, q *gen.Queries, id uuid.UUID) (bool, error) {
	cur, err := q.GetInventoryNode(ctx, id)
	if err != nil {
		return false, err
	}
	for _, a := range cur.Path[:len(cur.Path)-1] {
		n, err := q.GetInventoryNode(ctx, a)
		if err != nil {
			return false, err
		}
		if !n.Active {
			return true, nil
		}
	}
	return false, nil
}

// pick reads the given nodes of one root with their counts, in the order of ids.
func pick(ctx context.Context, q *gen.Queries, rootID uuid.UUID, ids []uuid.UUID) ([]Node, error) {
	nodes, err := loadNodes(ctx, q, &rootID, true)
	if err != nil {
		return nil, err
	}
	RollUp(nodes)
	by := make(map[uuid.UUID]Node, len(nodes))
	for _, n := range nodes {
		by[n.ID] = n
	}
	out := make([]Node, 0, len(ids))
	for _, id := range ids {
		out = append(out, by[id])
	}
	return out, nil
}

// checkGeom accepts "" (no shape) or a GeoJSON Point, Polygon or MultiPolygon.
func checkGeom(geojson string) error {
	if geojson == "" {
		return nil
	}
	var g struct {
		Type        string          `json:"type"`
		Coordinates json.RawMessage `json:"coordinates"`
	}
	if err := json.Unmarshal([]byte(geojson), &g); err != nil {
		return invalid("geom", "The shape is not valid GeoJSON.")
	}
	var coords []any
	if !slices.Contains([]string{"Point", "Polygon", "MultiPolygon"}, g.Type) ||
		json.Unmarshal(g.Coordinates, &coords) != nil || len(coords) == 0 {
		return invalid("geom", "The shape must be a point or a polygon.")
	}
	return nil
}

func audit(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, action string, detail any) error {
	b, err := json.Marshal(detail)
	if err != nil {
		return err
	}
	return q.InsertAdminAudit(ctx, gen.InsertAdminAuditParams{
		TenantID: tid, ActorUserID: uuidArg(actor.UserID), ActorEmail: actor.Email, Action: action, Detail: b,
	})
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
