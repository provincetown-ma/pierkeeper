package applications

import (
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

// TestMapCreatePermitErr: the database guard for one active permit per unit answers like the
// in-transaction check (ErrSpotUnavailable), and a duplicate number stays ErrPermitNumberTaken.
func TestMapCreatePermitErr(t *testing.T) {
	plain := errors.New("boom")
	cases := []struct {
		name string
		in   error
		want error
	}{
		{"unit taken in a race", &pgconn.PgError{Code: "23505", ConstraintName: "permits_active_unit_key"}, ErrSpotUnavailable},
		{"duplicate permit number", &pgconn.PgError{Code: "23505", ConstraintName: "permits_tenant_number_key"}, ErrPermitNumberTaken},
		{"another error", plain, plain},
	}
	for _, tc := range cases {
		if got := mapCreatePermitErr(tc.in); !errors.Is(got, tc.want) {
			t.Fatalf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}
