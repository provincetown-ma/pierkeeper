package auth

import "testing"

func TestPasswordHashVerify(t *testing.T) {
	h, err := Hash("correct horse battery staple")
	if err != nil {
		t.Fatal(err)
	}
	if h == "" || h == "correct horse battery staple" {
		t.Fatal("hash not produced")
	}
	ok, err := Verify("correct horse battery staple", h)
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Fatal("valid password rejected")
	}
	bad, _ := Verify("wrong", h)
	if bad {
		t.Fatal("wrong password accepted")
	}
}

func TestVerifyEmptyHash(t *testing.T) {
	ok, _ := Verify("anything", "") // unclaimed account: no hash
	if ok {
		t.Fatal("empty hash must never verify")
	}
}
