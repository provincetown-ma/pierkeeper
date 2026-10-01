package inventory

import (
	"slices"
	"strings"

	"github.com/google/uuid"
)

// Holder is who holds the active permit on a unit. Only admin reads carry it.
type Holder struct {
	PermitID     uuid.UUID
	PermitNumber string
	Name         string
	PeriodEnd    *string // "YYYY-MM-DD", or nil when the permit does not expire
}

// Node is one inventory node as the service sees it.
type Node struct {
	ID, RootID  uuid.UUID
	ParentID    *uuid.UUID
	Path        []uuid.UUID // the ancestors from the root, then the node itself
	Kind        string      // group | unit
	Name        string
	Position    int
	Active      bool
	GeomJSON    string // "" = no shape
	Traits      map[string]any
	Taken       bool    // a unit with an active permit
	Holder      *Holder // admin reads only
	OpenCount   int
	TotalCount  int
	MarkerPoint *[2]float64 // [lng, lat] where a map draws the node's marker
}

// IsUnit reports whether the node can hold a permit.
func (n Node) IsUnit() bool { return n.Kind == KindUnit }

// The two kinds of node.
const (
	KindGroup = "group"
	KindUnit  = "unit"
)

// effectivelyActive reports whether a node and every ancestor in byID are active. An
// ancestor that is not in byID (a pruned tree) does not count against it.
func effectivelyActive(byID map[uuid.UUID]*Node, n *Node) bool {
	for _, id := range n.Path {
		if a, ok := byID[id]; ok && !a.Active {
			return false
		}
	}
	return true
}

// RollUp sets OpenCount/TotalCount on every node. Each active unit under only active
// ancestors counts 1 toward itself and every ancestor. It is open when it is not taken.
// A retired node reports 0/0.
func RollUp(nodes []Node) {
	byID := make(map[uuid.UUID]*Node, len(nodes))
	for i := range nodes {
		nodes[i].OpenCount, nodes[i].TotalCount = 0, 0
		byID[nodes[i].ID] = &nodes[i]
	}
	for i := range nodes {
		u := &nodes[i]
		if !u.IsUnit() || !effectivelyActive(byID, u) {
			continue
		}
		for _, id := range u.Path {
			a, ok := byID[id]
			if !ok {
				continue
			}
			a.TotalCount++
			if !u.Taken {
				a.OpenCount++
			}
		}
	}
}

// PathLabel joins the names along a node's path: "Town Beach › Rack 3 › Slot 7".
func PathLabel(byID map[uuid.UUID]Node, n Node) string {
	names := make([]string, 0, len(n.Path))
	for _, id := range n.Path {
		if id == n.ID {
			names = append(names, n.Name)
			continue
		}
		if a, ok := byID[id]; ok {
			names = append(names, a.Name)
		}
	}
	return strings.Join(names, " › ")
}

// IsDescendant reports whether candidate sits under (or is) node.
func IsDescendant(node, candidate Node) bool {
	return slices.Contains(candidate.Path, node.ID)
}

// RebasePath returns the new path for a node in a moved subtree: the moved node's new
// parent path, then the part of the old path from the moved node down.
func RebasePath(oldPath []uuid.UUID, movedID uuid.UUID, newParentPath []uuid.UUID) []uuid.UUID {
	i := slices.Index(oldPath, movedID)
	if i < 0 {
		return slices.Clone(oldPath)
	}
	out := make([]uuid.UUID, 0, len(newParentPath)+len(oldPath)-i)
	out = append(out, newParentPath...)
	return append(out, oldPath[i:]...)
}

// Prune keeps only the given nodes' subtrees plus their ancestors (so a pruned tree still
// has its roots). With publicOnly it also drops every node that is retired or sits under a
// retired node. The order of nodes is kept, and each node appears once.
func Prune(nodes []Node, linked []uuid.UUID, publicOnly bool) []Node {
	byID := make(map[uuid.UUID]*Node, len(nodes))
	for i := range nodes {
		byID[nodes[i].ID] = &nodes[i]
	}
	linkSet := make(map[uuid.UUID]bool, len(linked))
	ancestors := map[uuid.UUID]bool{}
	for _, id := range linked {
		linkSet[id] = true
		if n, ok := byID[id]; ok {
			for _, a := range n.Path {
				ancestors[a] = true
			}
		}
	}
	out := []Node{}
	for i := range nodes {
		n := &nodes[i]
		keep := ancestors[n.ID]
		if !keep {
			for _, a := range n.Path {
				if linkSet[a] {
					keep = true
					break
				}
			}
		}
		if !keep {
			continue
		}
		if publicOnly && !effectivelyActive(byID, n) {
			continue
		}
		out = append(out, *n)
	}
	return out
}
