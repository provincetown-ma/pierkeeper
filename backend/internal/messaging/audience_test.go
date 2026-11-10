package messaging

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestNormalize(t *testing.T) {
	if _, err := (Audience{}).Normalize(); !errors.Is(err, ErrNoAudience) {
		t.Fatalf("empty audience: %v", err)
	}
	a, err := Audience{Everyone: true, OwesMoney: true}.Normalize()
	if err != nil || a.OwesMoney || !a.Everyone {
		t.Fatalf("everyone clears the filters: %+v %v", a, err)
	}
	id := uuid.New()
	a, _ = Audience{PermitTypeIDs: []uuid.UUID{id}}.Normalize()
	if len(a.HolderStatuses) != 1 || a.HolderStatuses[0] != "active" {
		t.Fatalf("a type alone means active holders: %+v", a)
	}
	var ae *AudienceError
	if _, err := (Audience{HolderStatuses: []string{"bogus"}}).Normalize(); !errors.As(err, &ae) || ae.Field != "holderStatuses" {
		t.Fatalf("bad status: %v", err)
	}
	if _, err := (Audience{UserIDs: []uuid.UUID{id}}).Normalize(); err != nil {
		t.Fatalf("people by hand alone: %v", err)
	}
	p := Audience{UserIDs: []uuid.UUID{id}}.params()
	if p.UseFilters {
		t.Fatal("people by hand alone must not match everyone")
	}
	if !(Audience{Everyone: true}).params().UseFilters {
		t.Fatal("everyone uses the (empty) filters")
	}
}

func TestSummary(t *testing.T) {
	m, k := uuid.New(), uuid.New()
	names := map[uuid.UUID]string{m: "Mooring", k: "Kayak rack"}
	cases := []struct {
		a    Audience
		want string
	}{
		{Audience{Everyone: true}, "Everyone"},
		{Audience{PermitTypeIDs: []uuid.UUID{m, k}, HolderStatuses: []string{"active"}}, "Holders of an active Mooring or Kayak rack permit"},
		{Audience{HolderStatuses: []string{"expired"}, OwesMoney: true}, "Holders of an expired permit · who owe money"},
		{Audience{ApplicantStatuses: []string{"waitlisted"}, PermitTypeIDs: []uuid.UUID{m}}, "Applicants for a Mooring permit (waitlisted)"},
		{Audience{HasVessel: true}, "People · with a boat"},
		{Audience{OwesMoney: true, Roles: []string{"user"}, UserIDs: []uuid.UUID{m, k}}, "People · who owe money · residents only · plus 2 people picked by hand"},
		{Audience{UserIDs: []uuid.UUID{m}}, "1 person picked by hand"},
		{Audience{Roles: []string{"admin", "user"}}, "Everyone"},
	}
	for _, c := range cases {
		if got := c.a.Summary(names); got != c.want {
			t.Errorf("Summary(%+v) = %q, want %q", c.a, got, c.want)
		}
	}
}

func TestValidateAndDeliveries(t *testing.T) {
	smsOff := func(c string) bool { return c != ChannelSMS }
	var ie *InputError
	if _, err := validate(SendInput{Subject: " ", Body: "x", Channels: []string{"email"}}, smsOff); !errors.As(err, &ie) || ie.Field != "subject" {
		t.Fatalf("blank subject: %v", err)
	}
	if _, err := validate(SendInput{Subject: "s", Body: "x", Channels: []string{"sms"}}, smsOff); !errors.As(err, &ie) || ie.Field != "channels" {
		t.Fatalf("sms off: %v", err)
	}
	if _, err := validate(SendInput{Subject: "s", Body: strings.Repeat("x", 700), Channels: []string{"sms"}}, func(string) bool { return true }); !errors.As(err, &ie) || ie.Field != "body" {
		t.Fatalf("long text: %v", err)
	}
	in, err := validate(SendInput{Subject: " s ", Body: "x", Channels: []string{"email", "email", "in_app"}}, smsOff)
	if err != nil || in.Subject != "s" || len(in.Channels) != 2 {
		t.Fatalf("dedup + trim: %+v %v", in, err)
	}
	if s, d := initialStatus(ChannelSMS, Recipient{}); s != "skipped" || d == "" {
		t.Fatalf("no phone → skipped: %s %s", s, d)
	}
	if s, _ := initialStatus(ChannelInApp, Recipient{}); s != "sent" {
		t.Fatalf("in-app is delivered at once: %s", s)
	}
	if s, _ := initialStatus(ChannelEmail, Recipient{Email: "a@x"}); s != "pending" {
		t.Fatalf("email waits for the sender: %s", s)
	}
	if got := Paragraphs("One\nline two\n\n\n  Three  \r\n\r\nFour"); len(got) != 3 || got[0] != "One\nline two" || got[1] != "Three" {
		t.Fatalf("paragraphs: %q", got)
	}
}

// A person with only a phone (issue #15): the email channel skips them with a reason, the text
// channel reaches the phone, and the in-app channel always delivers.
func TestDeliveriesForAPersonWithOnlyAPhone(t *testing.T) {
	p := Recipient{Phone: "+15085550142"}
	if s, d := initialStatus(ChannelEmail, p); s != "skipped" || d != "No email address" {
		t.Fatalf("email: %s %q", s, d)
	}
	if s, _ := initialStatus(ChannelSMS, p); s != "pending" {
		t.Fatalf("sms: %s", s)
	}
	if s, _ := initialStatus(ChannelInApp, p); s != "sent" {
		t.Fatalf("in app: %s", s)
	}
}
