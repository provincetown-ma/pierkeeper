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

func TestDefaultDraftFromLoaFt(t *testing.T) {
	cases := []struct {
		name string
		loa  float64
		want float64
	}{
		{"zero", 0, 0},
		{"negative", -10, 0},
		{"nan", math.NaN(), 0},
		{"inf", math.Inf(1), 0},
		{"small dinghy clamped to 1.5", 8, 1.5},
		{"20 ft boat", 20, 3.0},
		{"30 ft boat", 30, 4.5},
		{"40 ft boat", 40, 6.0},
		{"80 ft yacht hits 12.0", 80, 12.0},
		{"120 ft yacht clamped to 12.0", 120, 12.0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := DefaultDraftFtFromLoaFt(c.loa)
			if math.Abs(got-c.want) > 1e-9 {
				t.Fatalf("DefaultDraftFtFromLoaFt(%v) = %v, want %v", c.loa, got, c.want)
			}
			gotM := DefaultDraftMetersFromLoaFt(c.loa)
			wantM := c.want * 0.3048
			if math.Abs(gotM-wantM) > 1e-9 {
				t.Fatalf("DefaultDraftMetersFromLoaFt(%v) = %v, want %v", c.loa, gotM, wantM)
			}
		})
	}
}
