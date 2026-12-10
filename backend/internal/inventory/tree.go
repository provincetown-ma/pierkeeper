package inventory

import (
	"time"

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
	ID, RootID     uuid.UUID
	ParentID       *uuid.UUID
	Path           []uuid.UUID // the ancestors from the root, then the node itself
	Kind           string      // group | unit
	Name           string
	Code           string // units only: the town's code; "" = none
	Slug           string // roots only: the tree's URL slug; "" for a group or a unit
	Position       int
	Active         bool
	SharesLocation bool   // a group that shares its own point with every place beneath it
	GeomJSON       string // "" = no shape
	Traits         map[string]any
	Capacity       int         // a unit: how many active permits it holds; 0 with Unlimited, and on a group
	Unlimited      bool        // a unit with no limit; after RollUp also a group with such an active unit under it
	Held           int         // a unit: its active permits; after RollUp a group: those of its active units
	Taken          bool        // a unit with no room left
	Holder         *Holder     // admin reads only: the holder of a unit that holds one permit
	OpenCount      int         // the room left, in permits, over the units that have a limit
	TotalCount     int         // the capacity, in permits, over the units that have a limit
	MarkerPoint    *[2]float64 // [lng, lat] where a map draws the node's marker
}

// ArchivedNode is a soft-deleted inventory node shown in the archive list.
type ArchivedNode struct {
	ID             uuid.UUID
	ParentID       *uuid.UUID
	RootID         uuid.UUID
	Kind           string
	Name           string
	Code           string
	Slug           string
	Active         bool
	ParentLabel    string
	ParentArchived bool
	RemovedAt      time.Time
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

// RollUp sets OpenCount, TotalCount, Held and Unlimited on every node. Each active unit under
// only active ancestors counts toward itself and every ancestor: a unit with a limit adds its
// capacity to the total and its free room to the open count; a unit with no limit marks them
// Unlimited. A unit that holds one permit counts 1, as before. A retired node reports 0/0.
func RollUp(nodes []Node) {
	byID := make(map[uuid.UUID]*Node, len(nodes))
	for i := range nodes {
		n := &nodes[i]
		n.OpenCount, n.TotalCount = 0, 0
		if !n.IsUnit() {
			n.Held, n.Unlimited = 0, false
		}
		byID[n.ID] = n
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
			if a != u {
				a.Held += u.Held
			}
			if u.Unlimited {
				a.Unlimited = true
				continue
			}
			a.TotalCount += u.Capacity
			a.OpenCount += max(u.Capacity-u.Held, 0)
		}
	}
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
