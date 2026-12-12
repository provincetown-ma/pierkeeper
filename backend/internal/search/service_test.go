package search

import (
	"testing"

	"github.com/google/uuid"
)

func TestExtractContactsEmergencyAndAuthorized(t *testing.T) {
	pv := []byte(`{
		"full_name": "Marina Holder",
		"emergency_contact": "Sam Harbor (508) 555-0199",
		"authorized_contacts": [
			{"name": "Pat Mate", "role": "Co-captain", "phone": "+15085550188", "email": "pat@example.com"}
		]
	}`)
	agents := `[{"name":"Bay Broker","phone":"+15085550177","email":"broker@example.com","role":"Insurance agent"}]`

	ecName, ecPhone, auth := extractContacts(pv, agents, []string{"emergency_contact"})
	if ecName == nil || *ecName != "Sam Harbor" {
		t.Fatalf("emergency contact name: got %v, want Sam Harbor", ecName)
	}
	if ecPhone == nil || *ecPhone != "(508) 555-0199" {
		t.Fatalf("emergency contact phone: got %v, want (508) 555-0199", ecPhone)
	}
	if len(auth) != 2 {
		t.Fatalf("expected 2 authorized contacts, got %+v", auth)
	}
	if auth[0].Name != "Pat Mate" || auth[0].Role != "Co-captain" {
		t.Fatalf("unexpected first authorized contact: %+v", auth[0])
	}
	if auth[1].Name != "Bay Broker" || auth[1].Role != "Insurance agent" {
		t.Fatalf("unexpected second authorized contact: %+v", auth[1])
	}
}

func TestExtractContactsSeparateEmergencyFieldsAndDedup(t *testing.T) {
	pv := []byte(`{
		"emergency_contact_name": "Jordan Guard",
		"emergency_contact_phone": "+15085550111"
	}`)
	agents := `[
		{"name":"Bay Broker","phone":"+15085550177","email":"broker@example.com","role":"Insurance agent"},
		{"name":"Bay Broker","phone":"+15085550177","email":"broker@example.com","role":"Insurance agent"}
	]`

	ecName, ecPhone, auth := extractContacts(pv, agents, nil)
	if ecName == nil || *ecName != "Jordan Guard" {
		t.Fatalf("emergency contact name: got %v, want Jordan Guard", ecName)
	}
	if ecPhone == nil || *ecPhone != "+15085550111" {
		t.Fatalf("emergency contact phone: got %v, want +15085550111", ecPhone)
	}
	if len(auth) != 1 {
		t.Fatalf("expected 1 deduped contact, got %+v", auth)
	}
}

func TestRankingPrefersExactThenPrefixThenSubstring(t *testing.T) {
	id1 := uuid.MustParse("00000000-0000-0000-0000-000000000001")
	id2 := uuid.MustParse("00000000-0000-0000-0000-000000000002")
	id3 := uuid.MustParse("00000000-0000-0000-0000-000000000003")

	people := []PersonItem{
		{ID: id3, Name: "Mary Alice"},
		{ID: id2, Name: "Alice Cooper"},
		{ID: id1, Name: "Alice"},
	}
	sortPeople(people, "alice", "")
	if people[0].ID != id1 || people[1].ID != id2 || people[2].ID != id3 {
		t.Fatalf("unexpected ranking order: %+v", people)
	}
}
