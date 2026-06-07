package slug

import "testing"

func TestSlugify(t *testing.T) {
	tests := []struct {
		in   string
		want string
	}{
		{"Kayak Racks!", "kayak-racks"},
		{"Hello World", "hello-world"},
		{"  leading trailing  ", "leading-trailing"},
		{"multiple---hyphens", "multiple-hyphens"},
		{"!!!", "permit"},
		{"", "permit"},
		{"UPPERCASE", "uppercase"},
		{"foo--bar", "foo-bar"},
		{"   !!! ", "permit"},
		{"Mooring Permit", "mooring-permit"},
		{"dock slip #3", "dock-slip-3"},
	}
	for _, tc := range tests {
		got := Slugify(tc.in)
		if got != tc.want {
			t.Errorf("Slugify(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestValid(t *testing.T) {
	tests := []struct {
		in   string
		want bool
	}{
		{"kayak-rack", true},
		{"mooring", true},
		{"dock-slip-3", true},
		{"Bad Slug", false},
		{"", false},
		{"-x", false},
		{"x-", false},
		{"UPPER", false},
		{"has--double", false},
		{"123", true},
		{"a1b2", true},
	}
	for _, tc := range tests {
		got := Valid(tc.in)
		if got != tc.want {
			t.Errorf("Valid(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}
