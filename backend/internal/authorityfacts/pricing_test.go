package authorityfacts

import (
	"encoding/json"
	"errors"
	"math"
	"testing"

	"github.com/google/uuid"
)

func TestRatePriceCents(t *testing.T) {
	base20 := 20.0
	overage1500 := int64(1500)
	min15000 := int64(15000)

	// Per-vessel with base_length_ft = 20 and overage = $15/ft:
	// 18 ft -> 20000 cents; 20 ft -> 20000 cents; 25 ft -> 20000 + 5*1500 = 27500 cents.
	perVesselOverage := RateValue{
		AmountCents:       20000,
		Period:            PeriodSeason,
		Basis:             BasisPerVessel,
		BaseLengthFt:      &base20,
		OverageCentsPerFt: &overage1500,
	}
	for _, tc := range []struct {
		lenFt float64
		want  int64
	}{
		{18, 20000},
		{20, 20000},
		{25, 27500},
	} {
		got, err := RatePriceCents(perVesselOverage, tc.lenFt)
		if err != nil || got != tc.want {
			t.Fatalf("perVessel(%v) = %d, %v; want %d", tc.lenFt, got, err, tc.want)
		}
	}

	// Per-foot with minimum_cents = 15000 and base/overage:
	// 10 ft @ $10/ft = 10000 -> clamped to 15000.
	// 25 ft -> 20*1000 + 5*1500 = 27500.
	perFoot := RateValue{
		AmountCents:       1000,
		Period:            PeriodSeason,
		Basis:             BasisPerFoot,
		BaseLengthFt:      &base20,
		OverageCentsPerFt: &overage1500,
		MinimumCents:      &min15000,
	}
	if got, err := RatePriceCents(perFoot, 10); err != nil || got != 15000 {
		t.Fatalf("perFoot(10) = %d, %v; want 15000", got, err)
	}
	if got, err := RatePriceCents(perFoot, 25); err != nil || got != 27500 {
		t.Fatalf("perFoot(25) = %d, %v; want 27500", got, err)
	}

	// Plain per_foot without base length: 25 ft @ $12/ft = 30000.
	plainPerFoot := RateValue{AmountCents: 1200, Period: PeriodSeason, Basis: BasisPerFoot}
	if got, err := RatePriceCents(plainPerFoot, 25); err != nil || got != 30000 {
		t.Fatalf("plainPerFoot(25) = %d, %v; want 30000", got, err)
	}

	// Invalid cases.
	if _, err := RatePriceCents(plainPerFoot, 0); err == nil {
		t.Fatal("expected error for lengthFt = 0")
	}
	if _, err := RatePriceCents(RateValue{AmountCents: -1, Period: PeriodSeason, Basis: BasisPerFoot}, 25); err == nil {
		t.Fatal("expected error for negative amount_cents")
	}
	if _, err := RatePriceCents(RateValue{AmountCents: 100, Period: PeriodSeason, Basis: BasisPerFoot, BaseLengthFt: &base20}, 25); err == nil {
		t.Fatal("expected error for unpaired base_length_ft")
	}

	// Overflow protection in RatePriceCents.
	if _, err := RatePriceCents(RateValue{AmountCents: math.MaxInt64, Period: PeriodSeason, Basis: BasisPerFoot}, 2); err == nil {
		t.Fatal("expected overflow error for per_foot * 2")
	}
	if _, err := RatePriceCents(RateValue{AmountCents: 1000, Period: PeriodSeason, Basis: BasisPerFoot}, 1e18); err == nil {
		t.Fatal("expected overflow error for absurd lengthFt")
	}
	maxOverage := int64(math.MaxInt64)
	if _, err := RatePriceCents(RateValue{
		AmountCents: 100, Period: PeriodSeason, Basis: BasisPerVessel,
		BaseLengthFt: &base20, OverageCentsPerFt: &maxOverage,
	}, 25); err == nil {
		t.Fatal("expected overflow error for per_vessel overage")
	}
}

func TestSeasonalPriceCents(t *testing.T) {
	base20 := 20.0
	overage1500 := int64(1500)

	// 25 ft vessel on a seasonal fee with base length + overage per ft.
	seasonal := RateValue{
		AmountCents:       20000,
		Period:            PeriodSeason,
		Basis:             BasisPerVessel,
		BaseLengthFt:      &base20,
		OverageCentsPerFt: &overage1500,
	}
	if got, err := SeasonalPriceCents(seasonal, 25); err != nil || got != 27500 {
		t.Fatalf("season(25) = %d, %v; want 27500", got, err)
	}

	yearly := RateValue{AmountCents: 30000, Period: PeriodYear, Basis: BasisPerVessel}
	if got, err := SeasonalPriceCents(yearly, 25); err != nil || got != 30000 {
		t.Fatalf("year(25) = %d, %v; want 30000", got, err)
	}

	monthly := RateValue{AmountCents: 10000, Period: PeriodMonth, Basis: BasisPerVessel}
	if got, err := SeasonalPriceCents(monthly, 25); err != nil || got != 50000 {
		t.Fatalf("month default 5x = %d, %v; want 50000", got, err)
	}
	if got, err := SeasonalPriceCents(monthly, 25, SeasonalOptions{MonthsPerSeason: 4}); err != nil || got != 40000 {
		t.Fatalf("month override 4x = %d, %v; want 40000", got, err)
	}

	weekly := RateValue{AmountCents: 5000, Period: PeriodWeek, Basis: BasisPerVessel}
	if got, err := SeasonalPriceCents(weekly, 25); err != nil || got != 110000 {
		t.Fatalf("week default 22x = %d, %v; want 110000", got, err)
	}
	if got, err := SeasonalPriceCents(weekly, 25, SeasonalOptions{WeeksPerSeason: 20}); err != nil || got != 100000 {
		t.Fatalf("week override 20x = %d, %v; want 100000", got, err)
	}

	// Night, hour, and once rates are rejected as not seasonal.
	for _, p := range []string{PeriodNight, PeriodHour, PeriodOnce} {
		r := RateValue{AmountCents: 5000, Period: p, Basis: BasisPerVessel}
		if _, err := SeasonalPriceCents(r, 25); !errors.Is(err, ErrNotSeasonalRate) {
			t.Fatalf("period %q: err = %v, want ErrNotSeasonalRate", p, err)
		}
	}

	// Overflow protection in SeasonalPriceCents (month 5x / week 22x).
	if _, err := SeasonalPriceCents(RateValue{AmountCents: math.MaxInt64, Period: PeriodWeek, Basis: BasisPerVessel}, 25); err == nil {
		t.Fatal("expected overflow error for math.MaxInt64 * 22")
	}
	if _, err := SeasonalPriceCents(RateValue{AmountCents: math.MaxInt64/5 + 1, Period: PeriodMonth, Basis: BasisPerVessel}, 25); err == nil {
		t.Fatal("expected overflow error for > MaxInt64/5 * 5")
	}
}

func TestMatchRateCandidatesAndResidencyEquivalence(t *testing.T) {
	if !ResidencyMatches(ResidencyTaxpayer, ResidencyResident) || !ResidencyMatches(ResidencyResident, ResidencyTaxpayer) {
		t.Fatal("taxpayer and resident must match each other")
	}
	if !ResidencyMatches(ResidencyNonTaxpayer, ResidencyNonResident) || !ResidencyMatches(ResidencyNonResident, ResidencyNonTaxpayer) {
		t.Fatal("non_taxpayer and non_resident must match each other")
	}
	if ResidencyMatches(ResidencyTaxpayer, ResidencyNonResident) {
		t.Fatal("taxpayer must not match non_resident")
	}

	candidates := []RateCandidate{
		{
			FactID:     uuid.MustParse("00000000-0000-0000-0000-000000000001"),
			TownGeoid:  "2500155535",
			FieldKey:   "moorings.seasonal_fee",
			ValueRaw:   json.RawMessage(`{"amount_cents":20000,"period":"season","basis":"per_vessel"}`),
			Qualifiers: json.RawMessage(`{"residency":"taxpayer","use":"recreational","max_length_ft":30}`),
		},
		{
			FactID:     uuid.MustParse("00000000-0000-0000-0000-000000000002"),
			TownGeoid:  "2500155535",
			FieldKey:   "moorings.seasonal_fee",
			ValueRaw:   json.RawMessage(`{"amount_cents":5000,"period":"month","basis":"per_vessel"}`),
			Qualifiers: json.RawMessage(`{"residency":"resident","vessel_type":"sailboat"}`), // 5 * 5000 = 25000
		},
		{
			FactID:     uuid.MustParse("00000000-0000-0000-0000-000000000003"),
			TownGeoid:  "2500155535",
			FieldKey:   "moorings.seasonal_fee",
			ValueRaw:   json.RawMessage(`{"amount_cents":40000,"period":"season","basis":"per_vessel"}`),
			Qualifiers: json.RawMessage(`{"residency":"non_taxpayer"}`), // excluded for resident
		},
		{
			FactID:     uuid.MustParse("00000000-0000-0000-0000-000000000004"),
			TownGeoid:  "2500155535",
			FieldKey:   "moorings.seasonal_fee",
			ValueRaw:   json.RawMessage(`{"amount_cents":10000,"period":"season","basis":"per_vessel"}`),
			Qualifiers: json.RawMessage(`{"min_length_ft":30}`), // excluded for 25 ft
		},
		{
			FactID:     uuid.MustParse("00000000-0000-0000-0000-000000000005"),
			TownGeoid:  "2500155535",
			FieldKey:   "moorings.seasonal_fee",
			ValueRaw:   json.RawMessage(`{"amount_cents":4500,"period":"night","basis":"per_vessel"}`),
			Qualifiers: json.RawMessage(`{"residency":"resident"}`), // skipped when Seasonal=true
		},
	}

	res, err := MatchRateCandidates(candidates, ReferenceVessel{
		LengthFt:   25,
		Residency:  ResidencyResident,
		VesselType: VesselSailboat,
		Use:        UseRecreational,
		Seasonal:   true,
	})
	if err != nil {
		t.Fatalf("MatchRateCandidates: %v", err)
	}
	if len(res.Options) != 2 {
		t.Fatalf("len(options) = %d, want 2", len(res.Options))
	}
	if res.LowestPriceCents == nil || *res.LowestPriceCents != 20000 {
		t.Fatalf("lowest = %v, want 20000", res.LowestPriceCents)
	}
	if res.Options[0].PriceCents != 20000 || res.Options[1].PriceCents != 25000 {
		t.Fatalf("unexpected option prices: %+v", res.Options)
	}

	// Non-resident vessel matches non_taxpayer option.
	nonRes, err := MatchRateCandidates(candidates, ReferenceVessel{
		LengthFt:  25,
		Residency: ResidencyNonResident,
		Seasonal:  true,
	})
	if err != nil {
		t.Fatalf("MatchRateCandidates non-resident: %v", err)
	}
	if len(nonRes.Options) != 1 || nonRes.LowestPriceCents == nil || *nonRes.LowestPriceCents != 40000 {
		t.Fatalf("nonRes = %+v, want 1 option at 40000", nonRes)
	}

	// No match returns empty slice and nil LowestPriceCents.
	none, err := MatchRateCandidates(candidates, ReferenceVessel{
		LengthFt:  25,
		Residency: ResidencyNonResident,
		Use:       UseCommercial,
		Seasonal:  false,
	})
	// Note: fact 3 has no Use qualifier so it matches! Let's test min_length_ft mismatch with a dedicated candidate list.
	_ = none
	emptyRes, err := MatchRateCandidates(candidates[:1], ReferenceVessel{
		LengthFt:  35,
		Residency: ResidencyResident,
		Seasonal:  true,
	})
	if err != nil || len(emptyRes.Options) != 0 || emptyRes.LowestPriceCents != nil {
		t.Fatalf("expected empty result, got %+v, err=%v", emptyRes, err)
	}

	// Commercial vs recreational mismatch and vessel_type mismatch.
	useMismatch, err := MatchRateCandidates(candidates[:1], ReferenceVessel{
		LengthFt: 25,
		Use:      UseCommercial,
		Seasonal: true,
	})
	if err != nil || len(useMismatch.Options) != 0 {
		t.Fatalf("expected use mismatch empty result, got %+v err=%v", useMismatch, err)
	}
	typeMismatch, err := MatchRateCandidates(candidates[1:2], ReferenceVessel{
		LengthFt:   25,
		VesselType: VesselPowerboat,
		Seasonal:   true,
	})
	if err != nil || len(typeMismatch.Options) != 0 {
		t.Fatalf("expected vessel_type mismatch empty result, got %+v err=%v", typeMismatch, err)
	}

	// Non-seasonal comparison works on night/hour/once rates and tie-breaks deterministically.
	tieA := RateCandidate{
		FactID: uuid.MustParse("00000000-0000-0000-0000-000000000010"), TownGeoid: "2500155535",
		FieldKey: "transient.night_rate", ValueRaw: json.RawMessage(`{"amount_cents":5000,"period":"night","basis":"per_vessel"}`),
		DisplayOrder: 2,
	}
	tieB := RateCandidate{
		FactID: uuid.MustParse("00000000-0000-0000-0000-000000000011"), TownGeoid: "2500113450",
		FieldKey: "transient.night_rate", ValueRaw: json.RawMessage(`{"amount_cents":5000,"period":"night","basis":"per_vessel"}`),
		DisplayOrder: 1,
	}
	tieRes, err := MatchRateCandidates([]RateCandidate{tieA, tieB}, ReferenceVessel{LengthFt: 25, Seasonal: false})
	if err != nil || len(tieRes.Options) != 2 || tieRes.Options[0].TownGeoid != "2500113450" {
		t.Fatalf("unexpected tie-break result: %+v err=%v", tieRes, err)
	}

	// Invalid ReferenceVessel filters.
	for _, badRef := range []ReferenceVessel{
		{LengthFt: 0},
		{LengthFt: 25, Residency: "invalid"},
		{LengthFt: 25, VesselType: "invalid"},
		{LengthFt: 25, Use: "invalid"},
	} {
		if _, err := MatchRateCandidates(nil, badRef); err == nil {
			t.Fatalf("accepted invalid ReferenceVessel %+v", badRef)
		}
	}
}
