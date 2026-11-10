package inventory

import (
	"slices"
	"testing"

	"github.com/google/uuid"
)

// build makes a node under parent (nil = a root). It copies the parent's path.
func build(parent *Node, kind, name string) Node {
	id := uuid.New()
	n := Node{ID: id, Kind: kind, Name: name, Active: true}
	if kind == "unit" {
		n.Capacity = 1 // a place that holds one permit
	}
	if parent == nil {
		n.RootID = id
		n.Path = []uuid.UUID{id}
		return n
	}
	pid := parent.ID
	n.ParentID = &pid
	n.RootID = parent.RootID
	n.Path = append(slices.Clone(parent.Path), id)
	return n
}

func byID(nodes []Node) map[uuid.UUID]Node {
	m := map[uuid.UUID]Node{}
	for _, n := range nodes {
		m[n.ID] = n
	}
	return m
}

func TestRollUp(t *testing.T) {
	root := build(nil, "group", "Town Beach")
	rack1 := build(&root, "group", "Rack 1")
	rack2 := build(&root, "group", "Rack 2")
	empty := build(&root, "group", "Empty")
	a := build(&rack1, "unit", "Slot 1")
	b := build(&rack1, "unit", "Slot 2")
	b.Taken, b.Held = true, 1
	c := build(&rack2, "unit", "Slot 1")
	rack2.Active = false
	d := build(&root, "unit", "Loose")
	d.Active = false

	nodes := []Node{root, rack1, rack2, empty, a, b, c, d}
	nodes[0].OpenCount = 99 // RollUp resets stale counts
	RollUp(nodes)
	got := byID(nodes)

	check := func(n Node, open, total int) {
		t.Helper()
		g := got[n.ID]
		if g.OpenCount != open || g.TotalCount != total {
			t.Fatalf("%s: open/total = %d/%d, want %d/%d", n.Name, g.OpenCount, g.TotalCount, open, total)
		}
	}
	check(root, 1, 2)  // a open, b taken; rack 2 retired; d retired
	check(rack1, 1, 2) // a + b
	check(rack2, 0, 0) // retired group reports 0/0
	check(c, 0, 0)     // a unit under a retired group
	check(empty, 0, 0) // empty group
	check(a, 1, 1)
	check(b, 0, 1) // taken
	check(d, 0, 0) // retired unit
}

func TestPrune(t *testing.T) {
	root := build(nil, "group", "Town Beach")
	rack1 := build(&root, "group", "Rack 1")
	rack2 := build(&root, "group", "Rack 2")
	u1 := build(&rack1, "unit", "Slot 1")
	u2 := build(&rack2, "unit", "Slot 1")
	retired := build(&rack2, "unit", "Slot 2")
	retired.Active = false
	otherRoot := build(nil, "group", "Dock")
	ou := build(&otherRoot, "unit", "Berth 1")
	all := []Node{root, rack1, rack2, u1, u2, retired, otherRoot, ou}

	ids := func(nodes []Node) []uuid.UUID {
		out := []uuid.UUID{}
		for _, n := range nodes {
			out = append(out, n.ID)
		}
		return out
	}
	// Linked to Rack 2 only: Rack 2, its units and its ancestor (the root) stay.
	got := ids(Prune(all, []uuid.UUID{rack2.ID}, false))
	want := []uuid.UUID{root.ID, rack2.ID, u2.ID, retired.ID}
	if !slices.Equal(got, want) {
		t.Fatalf("prune rack2 = %v, want %v", got, want)
	}
	// publicOnly drops the retired unit.
	got = ids(Prune(all, []uuid.UUID{rack2.ID}, true))
	want = []uuid.UUID{root.ID, rack2.ID, u2.ID}
	if !slices.Equal(got, want) {
		t.Fatalf("public prune rack2 = %v, want %v", got, want)
	}
	// Overlapping links (the root AND Rack 2): every node appears once; the other root is out.
	pruned := Prune(all, []uuid.UUID{root.ID, rack2.ID}, true)
	got = ids(pruned)
	want = []uuid.UUID{root.ID, rack1.ID, rack2.ID, u1.ID, u2.ID}
	if !slices.Equal(got, want) {
		t.Fatalf("overlap prune = %v, want %v", got, want)
	}
	RollUp(pruned)
	if r := byID(pruned)[root.ID]; r.TotalCount != 2 || r.OpenCount != 2 {
		t.Fatalf("overlap roll-up root = %d/%d, want 2/2 (each unit once)", r.OpenCount, r.TotalCount)
	}
	// A retired ancestor drops the whole linked subtree on the public read.
	rack2Retired := slices.Clone(all)
	rack2Retired[2].Active = false
	if got := ids(Prune(rack2Retired, []uuid.UUID{rack2.ID}, true)); !slices.Equal(got, []uuid.UUID{root.ID}) {
		t.Fatalf("retired linked group = %v, want only the root", got)
	}
}

// A place holds its own quantity: a shared place with a limit adds its capacity and its free
// room, and a place with no limit marks itself and every group above it Unlimited.
func TestRollUpSharedPlaces(t *testing.T) {
	root := build(nil, "group", "Beach storage")
	west := build(&root, "unit", "West beach")
	west.Capacity, west.Unlimited, west.Held = 0, true, 7
	racks := build(&root, "group", "Racks")
	shared := build(&racks, "unit", "Dinghy dock")
	shared.Capacity, shared.Held = 10, 4
	over := build(&racks, "unit", "Over")
	over.Capacity, over.Held = 2, 3 // more permits than the limit never gives negative room
	slot := build(&racks, "unit", "Slot 1")
	retired := build(&root, "unit", "Old beach")
	retired.Unlimited, retired.Capacity, retired.Held, retired.Active = true, 0, 5, false

	nodes := []Node{root, west, racks, shared, over, slot, retired}
	nodes[2].Unlimited, nodes[2].Held = true, 99 // RollUp resets a group's stale values
	RollUp(nodes)
	got := byID(nodes)
	check := func(n Node, open, total, held int, unlimited bool) {
		t.Helper()
		g := got[n.ID]
		if g.OpenCount != open || g.TotalCount != total || g.Held != held || g.Unlimited != unlimited {
			t.Fatalf("%s: open/total/held/unlimited = %d/%d/%d/%v, want %d/%d/%d/%v",
				n.Name, g.OpenCount, g.TotalCount, g.Held, g.Unlimited, open, total, held, unlimited)
		}
	}
	check(racks, 7, 13, 7, false)  // 6 of 10, 0 of 2, 1 of 1
	check(root, 7, 13, 14, true)   // the racks, and West beach with no limit; the retired beach does not count
	check(west, 0, 0, 7, true)     // no limit: no open or total number
	check(shared, 6, 10, 4, false) // a unit keeps its own count
	check(retired, 0, 0, 5, true)  // retired: 0/0, its own values stay
}
