package inventory

import (
	"errors"
	"fmt"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestCodeSequence(t *testing.T) {
	cases := []struct {
		start string
		count int
		want  []string
	}{
		{"0097", 3, []string{"0097", "0098", "0099"}},
		{"240", 2, []string{"240", "241"}},
		{"99", 2, []string{"99", "100"}},
		{"009", 2, []string{"009", "010"}},
		{" 7 ", 1, []string{"7"}},
		{"", 3, nil},
		{"123456789012345678901234567890", 1, []string{"123456789012345678901234567890"}},
	}
	for _, c := range cases {
		got, err := codeSequence(c.start, c.count)
		if err != nil || !slices.Equal(got, c.want) {
			t.Errorf("codeSequence(%q, %d) = %v, %v; want %v", c.start, c.count, got, err, c.want)
		}
	}
	for _, bad := range []string{"A1", "1.5", "-3", "12a"} {
		_, err := codeSequence(bad, 1)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "codeStart" {
			t.Errorf("codeSequence(%q) = %v; want a codeStart refusal", bad, err)
		}
	}
}

func TestPlanBulk(t *testing.T) {
	plans, err := planBulk([]BulkRow{
		{Prefix: "Top", Start: 1, Count: 2, CodeStart: "001"},
		{Prefix: "Bottom", Start: 1, Count: 3, CodeStart: "003"},
	})
	if err != nil || len(plans) != 2 || plans[1].codes[2] != "005" || plans[1].names[0] != "Bottom 1" {
		t.Fatalf("planBulk: %v %+v", err, plans)
	}
	// Two rows that give one code twice.
	_, err = planBulk([]BulkRow{
		{Prefix: "Top", Start: 1, Count: 3, CodeStart: "001"},
		{Prefix: "Bottom", Start: 1, Count: 2, CodeStart: "003"},
	})
	if !errors.Is(err, ErrCodeTaken) {
		t.Fatalf("a code given twice: %v", err)
	}
	// The limit counts every row together.
	_, err = planBulk([]BulkRow{{Prefix: "A", Start: 1, Count: 300}, {Prefix: "B", Start: 1, Count: 201}})
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "count" {
		t.Fatalf("over the total limit: %v", err)
	}
	// A row with no prefix names each unit by its code.
	plans, err = planBulk([]BulkRow{{Count: 3, CodeStart: "241"}})
	if err != nil || plans[0].names[0] != "241" || plans[0].names[2] != "243" {
		t.Fatalf("no prefix: %v %+v", err, plans)
	}
	// A row with neither a prefix nor a code start is refused on field prefix.
	_, err = planBulk([]BulkRow{{Prefix: "A", Start: 1, Count: 1}, {Prefix: "  ", Start: 1, Count: 2}})
	if !errors.As(err, &fe) || fe.Field != "prefix" || fe.Message != "Row 2: Give a code start or a name." {
		t.Fatalf("no prefix, no code: %v", err)
	}
	// A bad row is named.
	_, err = planBulk([]BulkRow{{Prefix: "A", Start: 1, Count: 1}, {Prefix: "B", Start: 1, Count: 1, CodeStart: "x"}})
	if !errors.As(err, &fe) || fe.Field != "codeStart" || fe.Message[:7] != "Row 2: " {
		t.Fatalf("bad row 2: %v", err)
	}
}

// TestMapCodeViolation: a unique violation on the code index (two writers raced past the
// check) becomes the ErrCodeTaken refusal on field "code"; any other error passes through.
func TestMapCodeViolation(t *testing.T) {
	race := &pgconn.PgError{Code: "23505", ConstraintName: "inventory_nodes_tenant_code_key"}
	err := mapCodeViolation(fmt.Errorf("insert: %w", race), "097")
	var fe *FieldError
	if !errors.Is(err, ErrCodeTaken) || !errors.As(err, &fe) || fe.Field != "code" ||
		fe.Message != "Code 097 is already used by another unit." {
		t.Fatalf("race: %v", err)
	}
	other := &pgconn.PgError{Code: "23505", ConstraintName: "some_other_key"}
	if got := mapCodeViolation(other, "097"); got != error(other) {
		t.Fatalf("other constraint: %v", got)
	}
	if mapCodeViolation(nil, "097") != nil {
		t.Fatal("nil must stay nil")
	}
}
