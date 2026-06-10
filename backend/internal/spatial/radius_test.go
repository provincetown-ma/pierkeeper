package spatial

import (
	"math"
	"testing"
)

func TestSwingRadiusM(t *testing.T) {
	cases := []struct {
		name       string
		loaFt      float64
		allowanceM float64
		want       float64
	}{
		// 30 ft × 0.3048 = 9.144 m + 5 m allowance = 14.144 m (≈ today's flat 15 m)
		{"thirty foot default allowance", 30, 5, 9.144 + 5},
		{"zero loa", 0, 5, 5},
		{"zero allowance", 40, 0, 40 * 0.3048},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := SwingRadiusM(c.loaFt, c.allowanceM)
			if math.Abs(got-c.want) > 1e-9 {
				t.Fatalf("SwingRadiusM(%v,%v) = %v, want %v", c.loaFt, c.allowanceM, got, c.want)
			}
		})
	}
}

func TestDraftMetersFromFieldValues(t *testing.T) {
	const ftM = 0.3048
	cases := []struct {
		name string
		json string
		want float64 // meters
	}{
		{"number", `{"draft_ft":4.5}`, 4.5 * ftM},
		{"string", `{"draft_ft":"4.5"}`, 4.5 * ftM},
		{"integer number", `{"draft_ft":3}`, 3 * ftM},
		{"missing key", `{"beam_ft":10}`, 0},
		{"zero", `{"draft_ft":0}`, 0},
		{"negative", `{"draft_ft":-2}`, 0},
		{"unparseable string", `{"draft_ft":"deep"}`, 0},
		{"empty bytes", ``, 0},
		{"null value", `{"draft_ft":null}`, 0},
		{"with other fields", `{"propulsion":"sail","draft_ft":"6.0","beam_ft":12}`, 6.0 * ftM},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := DraftMetersFromFieldValues([]byte(c.json))
			if math.Abs(got-c.want) > 1e-9 {
				t.Fatalf("DraftMetersFromFieldValues(%q) = %v, want %v", c.json, got, c.want)
			}
		})
	}
}

func TestDraftFeetFromFieldValues(t *testing.T) {
	cases := []struct {
		name string
		json string
		want float64 // feet
	}{
		{"number", `{"draft_ft":4.5}`, 4.5},
		{"string", `{"draft_ft":"4.5"}`, 4.5},
		{"missing", `{"beam_ft":10}`, 0},
		{"zero", `{"draft_ft":0}`, 0},
		{"empty", ``, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := DraftFeetFromFieldValues([]byte(c.json))
			if math.Abs(got-c.want) > 1e-9 {
				t.Fatalf("DraftFeetFromFieldValues(%q) = %v, want %v", c.json, got, c.want)
			}
		})
	}
}
