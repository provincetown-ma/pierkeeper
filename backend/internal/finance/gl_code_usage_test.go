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
		{GLCodeUsage{ProductCount: 1}, "You cannot delete GL code 4200. It is in use by 1 product. Deactivate it instead."},
		{GLCodeUsage{PermitTypeCount: 1, ProductCount: 2, ChargeCount: 3}, "You cannot delete GL code 4200. It is in use by 1 permit type, 2 products and 3 charges. Deactivate it instead."},
	}
	for _, c := range cases {
		if got := GLCodeInUseMessage("4200", c.u); got != c.want {
			t.Errorf("%+v:\n got %q\nwant %q", c.u, got, c.want)
		}
	}
	if !(GLCodeUsage{ProductCount: 1}).InUse() {
		t.Error("a code a product uses is in use")
	}
	if (GLCodeUsage{}).InUse() {
		t.Error("an empty usage is not in use")
	}
}

func TestGLCodeNeededMessage(t *testing.T) {
	kayak := GLCodeTypeUse{Name: "Kayak Rack", Kind: "permit type"}
	ice := GLCodeTypeUse{Name: "Ice", Kind: "product"}
	cases := []struct {
		types []GLCodeTypeUse
		fee   bool
		want  string
	}{
		{[]GLCodeTypeUse{kayak}, false, "Used by Kayak Rack (permit type). Give it another GL code first."},
		{[]GLCodeTypeUse{ice}, false, "Used by Ice (product). Give it another GL code first."},
		{[]GLCodeTypeUse{ice, kayak}, false, "Used by Ice (product) and Kayak Rack (permit type). Give it another GL code first."},
		{[]GLCodeTypeUse{{Name: "A", Kind: "permit type"}, {Name: "B", Kind: "permit type"}, {Name: "C", Kind: "product"}}, false,
			"Used by A (permit type), B (permit type) and C (product). Give it another GL code first."},
		{[]GLCodeTypeUse{{Name: "Kayak Rack", Kind: "permit type", ActivePermits: 12, OpenApplications: 3}}, false,
			"Used by Kayak Rack (permit type, 12 active permits, 3 open applications). Give it another GL code first."},
		{[]GLCodeTypeUse{{Name: "Kayak Rack", Kind: "permit type", ActivePermits: 1}, {Name: "Shed", Kind: "permit type", OpenApplications: 1}}, false,
			"Used by Kayak Rack (permit type, 1 active permit) and Shed (permit type, 1 open application). Give it another GL code first."},
		{nil, true, "Used as the processing-fee GL code. Choose another fee GL code first."},
		{[]GLCodeTypeUse{kayak}, true, "Used by Kayak Rack (permit type). Give it another GL code first. Used as the processing-fee GL code. Choose another fee GL code first."},
	}
	for _, c := range cases {
		if got := GLCodeNeededMessage(c.types, c.fee); got != c.want {
			t.Errorf("%v %v:\n got %q\nwant %q", c.types, c.fee, got, c.want)
		}
	}
}
