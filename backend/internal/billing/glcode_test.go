package billing

import "testing"

func TestGLCodeUsable(t *testing.T) {
	cases := []struct {
		code   string
		active bool
		want   bool
	}{
		{"4000-MOORING", true, true},
		{"4000-MOORING", false, false},
		{"UNASSIGNED", true, false},
		{"unassigned", true, false},
		{" Unassigned ", true, false},
		{"UNASSIGNED-2", true, true},
		{"", true, false},
	}
	for _, c := range cases {
		if got := GLCodeUsable(c.code, c.active); got != c.want {
			t.Errorf("GLCodeUsable(%q, %v) = %v, want %v", c.code, c.active, got, c.want)
		}
	}
}
