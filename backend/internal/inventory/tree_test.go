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
	b.Taken = true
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

func TestPathLabel(t *testing.T) {
	root := build(nil, "group", "Town Beach")
	rack := build(&root, "group", "Rack 3")
	slot := build(&rack, "unit", "Slot 7")
	m := byID([]Node{root, rack, slot})
	if got := PathLabel(m, slot); got != "Town Beach › Rack 3 › Slot 7" {
		t.Fatalf("label = %q", got)
	}
	if got := PathLabel(m, root); got != "Town Beach" {
		t.Fatalf("root label = %q", got)
	}
}

func TestIsDescendant(t *testing.T) {
	root := build(nil, "group", "Root")
	rack := build(&root, "group", "Rack")
	slot := build(&rack, "unit", "Slot")
	other := build(&root, "group", "Other")
	if !IsDescendant(rack, slot) || !IsDescendant(rack, rack) || !IsDescendant(root, slot) {
		t.Fatal("want slot under rack, rack under itself, slot under root")
	}
	if IsDescendant(slot, rack) || IsDescendant(other, slot) {
		t.Fatal("rack is not under slot; slot is not under other")
	}
}

func TestRebasePath(t *testing.T) {
	// Old tree: R1 › A › B › C (C three deep under A). Move A under R2 › G.
	r1, a, b, c := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	r2, g := uuid.New(), uuid.New()
	newParent := []uuid.UUID{r2, g}
	cases := []struct {
		old, want []uuid.UUID
	}{
		{[]uuid.UUID{r1, a}, []uuid.UUID{r2, g, a}},
		{[]uuid.UUID{r1, a, b}, []uuid.UUID{r2, g, a, b}},
		{[]uuid.UUID{r1, a, b, c}, []uuid.UUID{r2, g, a, b, c}},
	}
	for _, tc := range cases {
		if got := RebasePath(tc.old, a, newParent); !slices.Equal(got, tc.want) {
			t.Fatalf("RebasePath(%v) = %v, want %v", tc.old, got, tc.want)
		}
	}
	// The new parent path is not changed by the call.
	if len(newParent) != 2 {
		t.Fatal("newParentPath was modified")
	}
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
