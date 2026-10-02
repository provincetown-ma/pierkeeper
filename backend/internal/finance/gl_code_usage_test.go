package finance

import "testing"

func TestGLCodeInUseMessage(t *testing.T) {
	cases := []struct {
		u    GLCodeUsage
		want string
	}{
		{GLCodeUsage{PermitTypeCount: 1}, "You cannot delete GL code 4200. It is in use by 1 permit type. Deactivate it instead."},
		{GLCodeUsage{UsedByFee: true}, "You cannot delete GL code 4200. It is in use by the processing fee setting. Deactivate it instead."},
		{GLCodeUsage{PermitTypeCount: 2, ChargeCount: 1}, "You cannot delete GL code 4200. It is in use by 2 permit types and 1 charge. Deactivate it instead."},
		{GLCodeUsage{PermitTypeCount: 2, UsedByFee: true, ChargeCount: 5}, "You cannot delete GL code 4200. It is in use by 2 permit types, the processing fee setting and 5 charges. Deactivate it instead."},
	}
	for _, c := range cases {
		if got := GLCodeInUseMessage("4200", c.u); got != c.want {
			t.Errorf("%+v:\n got %q\nwant %q", c.u, got, c.want)
		}
	}
	if (GLCodeUsage{}).InUse() {
		t.Error("an empty usage is not in use")
	}
}

func TestGLCodeNeededMessage(t *testing.T) {
	cases := []struct {
		names []string
		fee   bool
		want  string
	}{
		{[]string{"Kayak Rack"}, false, "Used by Kayak Rack. Give it another GL code first."},
		{[]string{"Kayak Rack", "Shed"}, false, "Used by Kayak Rack and Shed. Give it another GL code first."},
		{[]string{"A", "B", "C"}, false, "Used by A, B and C. Give it another GL code first."},
		{nil, true, "Used as the processing-fee GL code. Choose another fee GL code first."},
		{[]string{"Kayak Rack"}, true, "Used by Kayak Rack. Give it another GL code first. Used as the processing-fee GL code. Choose another fee GL code first."},
	}
	for _, c := range cases {
		if got := GLCodeNeededMessage(c.names, c.fee); got != c.want {
			t.Errorf("%v %v:\n got %q\nwant %q", c.names, c.fee, got, c.want)
		}
	}
}
