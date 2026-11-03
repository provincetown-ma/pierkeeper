package compliance

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func day(s string) time.Time {
	d, err := time.Parse("2006-01-02", s)
	if err != nil {
		panic(err)
	}
	return d
}

func dp(s string) *time.Time { d := day(s); return &d }

func TestStateFor(t *testing.T) {
	today := day("2026-11-02")
	for _, c := range []struct {
		due  *time.Time
		want State
	}{
		{nil, StateMissing},
		{dp("2026-12-03"), StateOK},      // 31 days ahead
		{dp("2026-12-02"), StateDueSoon}, // 30 days ahead
		{dp("2026-11-02"), StateDueSoon}, // due today: not late yet
		{dp("2026-11-01"), StateLate},
	} {
		if got := stateFor(today, c.due); got != c.want {
			t.Errorf("due %v: %s, want %s", c.due, got, c.want)
		}
	}
}

func TestStage(t *testing.T) {
	due := dp("2026-12-02")
	for _, c := range []struct {
		today string
		want  string
	}{
		{"2026-11-01", ""}, // 31 days before: nothing
		{"2026-11-02", "30d"},
		{"2026-12-01", "30d"},
		{"2026-12-02", "due"},
		{"2026-12-08", "due"},
		{"2026-12-09", "late-1"},
		{"2026-12-16", "late-2"},
	} {
		stage, key := Stage(day(c.today), Item{DueOn: due, State: stateFor(day(c.today), due)})
		if stage != c.want || (stage != "" && !key.Equal(*due)) {
			t.Errorf("%s: stage %q key %v, want %q", c.today, stage, key, c.want)
		}
	}
	// A missing item (no date) reminds once per week, keyed by that week's Monday.
	for _, c := range []struct{ today, monday string }{
		{"2026-11-02", "2026-11-02"}, {"2026-11-08", "2026-11-02"}, {"2026-11-09", "2026-11-09"},
	} {
		stage, key := Stage(day(c.today), Item{State: StateMissing})
		if stage != "missing" || !key.Equal(day(c.monday)) {
			t.Errorf("missing on %s: %q %v, want week of %s", c.today, stage, key, c.monday)
		}
	}
	// A missing item whose date has passed (a failed device check that is also overdue)
	// follows its date, like a late item.
	if stage, key := Stage(day("2026-12-16"), Item{DueOn: due, State: StateMissing}); stage != "late-2" || !key.Equal(*due) {
		t.Errorf("missing and past due: %q %v", stage, key)
	}
	if got := itoa(0); got != "0" {
		t.Errorf("itoa(0) = %q", got)
	}
	if stage, _ := Stage(day("2026-11-02"), Item{DueOn: dp("2027-11-02"), State: StateOK}); stage != "" {
		t.Errorf("an OK item reminded: %q", stage)
	}
}

func TestEvaluate(t *testing.T) {
	today := day("2026-11-02")
	arel, pete := uuid.New(), uuid.New()
	in := Inputs{
		Today:          today,
		SuperUsers:     []Person{{ID: arel, Name: "Arel English"}, {ID: pete, Name: "Pete Whinn"}},
		ResponsibleID:  &arel,
		BackupID:       &pete,
		AdoptedOn:      dp("2026-11-02"),
		NextReviewOn:   dp("2027-11-02"),
		Providers:      []Provider{{Key: "p1", Name: "Railway", NextReviewOn: dp("2027-11-02"), TermsAccepted: false, Actions: "Sign the DPA."}},
		Devices:        []Device{{Key: "d1", Name: "Arel's MacBook", OwnerID: &arel, DiskEncrypted: true, AutomaticUpdates: true, MalwareProtection: true, NextCheckOn: dp("2027-11-02")}},
		Trainings:      []Training{{PersonID: arel, Name: "Arel English", ConfirmedOn: dp("2026-11-02")}, {PersonID: pete, Name: "Pete Whinn"}},
		LastDrill:      nil,
		EvidenceReview: []Evidence{{Key: "e1", Title: "Railway SOC 2", NextReviewOn: dp("2026-11-20")}},
		Offboardings:   []Offboarding{{Key: "o1", Name: "Seth", Complete: false}, {Key: "o2", Name: "Done Person", Complete: true}},
	}
	got := map[string]Item{}
	for _, it := range Evaluate(in) {
		got[it.Key] = it
	}
	want := map[string]State{
		"program.people":                StateOK,
		"program.adopted":               StateOK,
		"program.review":                StateOK,
		"provider.p1":                   StateMissing, // terms not accepted: an action is open
		"device.d1":                     StateMissing, // the firewall is off
		"device.owner." + pete.String(): StateMissing,
		"training." + arel.String():     StateOK,
		"training." + pete.String():     StateMissing,
		"drill":                         StateMissing,
		"evidence.e1":                   StateDueSoon,
		"offboarding.o1":                StateMissing,
	}
	for k, w := range want {
		if it, ok := got[k]; !ok || it.State != w {
			t.Errorf("%s: %+v, want %s", k, it, w)
		}
	}
	if _, ok := got["offboarding.o2"]; ok {
		t.Error("a complete offboarding is listed")
	}
	if a := got["device.d1"].Action; a != "Fix Arel's MacBook: turn on the firewall." {
		t.Errorf("device action: %q", a)
	}
	if a := got["provider.p1"].Action; a != "Finish the open actions for Railway: Sign the DPA." {
		t.Errorf("provider action: %q", a)
	}
	if d := got["training."+arel.String()].DueOn; d == nil || !d.Equal(day("2027-11-02")) {
		t.Errorf("training due: %v", d)
	}
	// The list is sorted: late, then missing, then due soon, then OK.
	items := Evaluate(in)
	for i := 1; i < len(items); i++ {
		if rank(items[i-1].State) > rank(items[i].State) {
			t.Fatalf("not sorted at %d: %s before %s", i, items[i-1].State, items[i].State)
		}
	}
	// No program people and no providers: each is missing.
	empty := Evaluate(Inputs{Today: today})
	keys := map[string]State{}
	for _, it := range empty {
		keys[it.Key] = it.State
	}
	for _, k := range []string{"program.people", "program.adopted", "program.review", "providers", "drill"} {
		if keys[k] != StateMissing {
			t.Errorf("empty program: %s = %q, want missing", k, keys[k])
		}
	}
}

func TestEvaluateTheRestOfTheProgram(t *testing.T) {
	today := day("2026-11-02")
	in := Inputs{
		Today:            today,
		LegalConfirmedOn: nil,
		ContactsComplete: false,
		Coverage: []Coverage{
			{Code: "17.04(1)", Label: "Secure sign-in", LatestOn: dp("2026-11-02")},
			{Code: "17.03(2)(g)", Label: "Physical access to records"},
			{Code: "backup", Label: "Backup restore test", LatestOn: dp("2025-10-01")},
		},
		MonitoringLastOn: dp("2026-11-01"),
		OpenFindings:     []Finding{{Key: "f1", Summary: "Boss Admin opened 40 documents on November 1, 2026"}},
	}
	got := map[string]Item{}
	for _, it := range Evaluate(in) {
		got[it.Key] = it
	}
	for key, want := range map[string]State{
		"program.legal":         StateMissing,
		"program.contacts":      StateMissing,
		"coverage.17.04(1)":     StateOK,
		"coverage.17.03(2)(g)":  StateMissing,
		"coverage.backup":       StateLate, // a year and a month ago
		"monitoring.monthly":    StateOK,   // never "due soon": the server records it by itself
		"monitoring.finding.f1": StateMissing,
	} {
		if it, ok := got[key]; !ok || it.State != want {
			t.Errorf("%s: %+v, want %s", key, it, want)
		}
	}
	if a := got["coverage.17.03(2)(g)"].Action; a != "Add evidence for physical access to records (17.03(2)(g))." {
		t.Errorf("coverage action: %q", a)
	}
	if a := got["monitoring.finding.f1"].Action; a != "Review the finding: Boss Admin opened 40 documents on November 1, 2026." {
		t.Errorf("finding action: %q", a)
	}
	if d := got["monitoring.monthly"].DueOn; d == nil || !d.Equal(day("2026-12-06")) {
		t.Errorf("monitoring due: %v", d)
	}
	late := in
	late.MonitoringLastOn = dp("2026-09-20")
	for _, it := range Evaluate(late) {
		if it.Key == "monitoring.monthly" && it.State != StateLate {
			t.Errorf("a missing month: %s, want late", it.State)
		}
	}
	in.LegalConfirmedOn, in.ContactsComplete, in.MonitoringLastOn = dp("2026-11-02"), true, nil
	got = map[string]Item{}
	for _, it := range Evaluate(in) {
		got[it.Key] = it
	}
	if got["program.legal"].State != StateOK || got["program.contacts"].State != StateOK || got["monitoring.monthly"].State != StateMissing {
		t.Errorf("after: legal=%s contacts=%s monitoring=%s", got["program.legal"].State, got["program.contacts"].State, got["monitoring.monthly"].State)
	}
}
