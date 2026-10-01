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
