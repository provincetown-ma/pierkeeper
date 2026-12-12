package authorityfacts

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// ErrTownSheetDisabled is returned when TownSheet is turned off for a town.
var ErrTownSheetDisabled = errors.New("townSheet feature disabled")

// PublicTownFact represents one approved, public researched fact prepared for TownSheet.
type PublicTownFact struct {
	ID              uuid.UUID
	FieldKey        string
	Label           string
	ValueType       string
	Unit            *string
	Value           json.RawMessage
	Summary         *string
	Qualifiers      *Qualifiers
	SourceURL       *string
	LastConfirmedAt *time.Time
}

// PublicTownFactsResult holds public researched facts grouped for the public Town Sheet.
type PublicTownFactsResult struct {
	IsCustomer bool
	CheckedAt  *time.Time
	Moorings   []PublicTownFact
	Slips      []PublicTownFact
	Transient  []PublicTownFact
	LaunchRamp []PublicTownFact
	Office     []PublicTownFact
	Links      []PublicTownFact
}

// GetTownPublicFacts returns approved, public researched facts for a visible town.
// Customer Authorities return IsCustomer=true with empty groups.
// Unknown towns and hidden unlinked towns return ErrTownNotFound.
func (s *Service) GetTownPublicFacts(ctx context.Context, geoid string) (PublicTownFactsResult, error) {
	cleanGeoid := strings.TrimSpace(geoid)
	if !townGeoidRe.MatchString(cleanGeoid) {
		return PublicTownFactsResult{}, bad("geoid", "Enter a 10-digit Census town geoid.")
	}

	q := s.store.Queries()
	town, err := q.GetPublicTownForFacts(ctx, cleanGeoid)
	if errors.Is(err, pgx.ErrNoRows) {
		return PublicTownFactsResult{}, ErrTownNotFound
	}
	if err != nil {
		return PublicTownFactsResult{}, err
	}
	if !town.IsCustomer && town.Hidden {
		return PublicTownFactsResult{}, ErrTownNotFound
	}
	if !town.TownSheetEnabled {
		return PublicTownFactsResult{}, ErrTownSheetDisabled
	}

	out := PublicTownFactsResult{
		IsCustomer: town.IsCustomer,
		Moorings:   make([]PublicTownFact, 0),
		Slips:      make([]PublicTownFact, 0),
		Transient:  make([]PublicTownFact, 0),
		LaunchRamp: make([]PublicTownFact, 0),
		Office:     make([]PublicTownFact, 0),
		Links:      make([]PublicTownFact, 0),
	}
	if town.IsCustomer {
		return out, nil
	}

	rows, err := q.ListPublicAuthorityFactsByTown(ctx, town.Geoid)
	if err != nil {
		return PublicTownFactsResult{}, err
	}

	for _, r := range rows {
		valBytes := json.RawMessage(r.Value)
		if r.ValueType == TypeLink {
			var rawURL string
			if err := json.Unmarshal(r.Value, &rawURL); err != nil {
				continue
			}
			safeLink, ok := sanitizePublicHTTPURL(rawURL)
			if !ok {
				continue
			}
			encoded, err := json.Marshal(safeLink)
			if err != nil {
				continue
			}
			valBytes = encoded
		}

		var srcURL *string
		if safeSrc, ok := sanitizePublicHTTPURL(r.SourceUrl); ok {
			srcURL = &safeSrc
		}

		var summary *string
		if r.ValueType == TypeRate {
			summary = publicRateSummaryFromJSON(r.FieldKey, r.FieldLabel, r.Value)
		}

		var qualPtr *Qualifiers
		if len(r.Qualifiers) > 0 {
			var qual Qualifiers
			if err := json.Unmarshal(r.Qualifiers, &qual); err == nil && !qualifiersEmpty(qual) {
				qualPtr = &qual
			}
		}

		confirmedAt := pgTimestampOrNil(r.LastConfirmedAt)
		if confirmedAt != nil {
			if out.CheckedAt == nil || confirmedAt.After(*out.CheckedAt) {
				t := confirmedAt.UTC()
				out.CheckedAt = &t
			}
		}

		fact := PublicTownFact{
			ID:              r.ID,
			FieldKey:        r.FieldKey,
			Label:           PublicFactLabel(r.FieldKey, r.FieldLabel, r.ValueType),
			ValueType:       r.ValueType,
			Unit:            r.Unit,
			Value:           valBytes,
			Summary:         summary,
			Qualifiers:      qualPtr,
			SourceURL:       srcURL,
			LastConfirmedAt: confirmedAt,
		}

		switch r.GroupKey {
		case GroupMoorings:
			out.Moorings = append(out.Moorings, fact)
		case GroupSlips:
			out.Slips = append(out.Slips, fact)
		case GroupTransient:
			out.Transient = append(out.Transient, fact)
		case GroupLaunchRamp:
			out.LaunchRamp = append(out.LaunchRamp, fact)
		case GroupOffice:
			out.Office = append(out.Office, fact)
		case GroupLinks:
			out.Links = append(out.Links, fact)
		}
	}

	return out, nil
}

func qualifiersEmpty(q Qualifiers) bool {
	return q.Residency == "" &&
		q.VesselType == "" &&
		q.Use == "" &&
		q.MinLengthFt == nil &&
		q.MaxLengthFt == nil &&
		q.Location == ""
}

func sanitizePublicHTTPURL(raw string) (string, bool) {
	s := strings.TrimSpace(raw)
	if s == "" || len(s) > MaxURLLength {
		return "", false
	}
	for _, r := range s {
		if unicode.IsSpace(r) || r <= 0x1f || r == 0x7f {
			return "", false
		}
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Host == "" {
		return "", false
	}
	if !isValidDomainHost(u.Hostname()) {
		return "", false
	}
	return u.String(), true
}

var publicFieldLabels = map[string]string{
	"office.official_website":       "Town website",
	"office.harbor_page":            "Harbor page",
	"moorings.application_link":     "Mooring application",
	"moorings.waitlist_link":        "Mooring waitlist",
	"moorings.waitlist_standings_link": "Mooring waitlist standings",
	"moorings.fees_link":            "Mooring fees",
	"slips.application_link":        "Slip application",
	"slips.waitlist_link":           "Slip waitlist",
	"slips.waitlist_standings_link": "Slip waitlist standings",
	"slips.fees_link":               "Slip fees",
	"transient.booking_link":        "Reserve a transient berth",
	"launch_ramp.link":              "Launch ramp information",
	"links.regulations":             "Harbor regulations",
	"links.forms":                   "Harbor forms",
}

// PublicFactLabel returns a concise public display label for a field.
func PublicFactLabel(fieldKey, fallbackLabel, valueType string) string {
	if clean, ok := publicFieldLabels[fieldKey]; ok {
		return clean
	}
	trimmed := strings.TrimSpace(fallbackLabel)
	if valueType == TypeLink {
		lower := strings.ToLower(trimmed)
		if strings.HasSuffix(lower, " link") && len(trimmed) > 5 {
			return strings.TrimSpace(trimmed[:len(trimmed)-5])
		}
	}
	if trimmed != "" {
		return trimmed
	}
	return fieldKey
}

func publicRateSummaryFromJSON(fieldKey, fallbackLabel string, raw json.RawMessage) *string {
	var rate RateValue
	if err := json.Unmarshal(raw, &rate); err != nil {
		return nil
	}
	if rate.Period == "" || rate.Basis == "" {
		return nil
	}
	text := FormatPublicRateSummary(fieldKey, fallbackLabel, rate)
	return &text
}

// FormatPublicRateSummary formats a clean human-readable summary line for a rate fact.
func FormatPublicRateSummary(fieldKey, fallbackLabel string, rate RateValue) string {
	subject := publicRateSubject(fieldKey, fallbackLabel)
	hasOverage := rate.OverageCentsPerFt != nil && *rate.OverageCentsPerFt > 0
	hasMin := rate.MinimumCents != nil && *rate.MinimumCents > 0

	periodSuffix := ""
	switch rate.Period {
	case PeriodNight:
		periodSuffix = "/night"
	case PeriodHour:
		periodSuffix = "/hr"
	case PeriodWeek:
		periodSuffix = "/wk"
	case PeriodMonth:
		periodSuffix = "/mo"
	}

	if rate.AmountCents == 0 {
		if !hasOverage && !hasMin {
			return subject + ": Free"
		}
		if hasMin && !hasOverage {
			return subject + " from " + formatSummaryMoney(*rate.MinimumCents) + periodSuffix
		}
		overage := formatSummaryMoney(*rate.OverageCentsPerFt) + "/ft" + periodSuffix
		if rate.BaseLengthFt != nil && *rate.BaseLengthFt > 0 {
			overage += " over " + strconv.FormatFloat(*rate.BaseLengthFt, 'f', -1, 64) + " ft"
		}
		summary := subject + " from " + overage
		if hasMin {
			summary += " (min " + formatSummaryMoney(*rate.MinimumCents) + ")"
		}
		return summary
	}

	price := formatSummaryMoney(rate.AmountCents)
	if rate.Basis == BasisPerFoot {
		price += "/ft"
	}
	price += periodSuffix

	summary := subject + " from " + price
	if hasMin {
		summary += " (min " + formatSummaryMoney(*rate.MinimumCents) + ")"
	}
	return summary
}

func publicRateSubject(fieldKey, fallbackLabel string) string {
	switch fieldKey {
	case "moorings.seasonal_fee":
		return "Seasonal mooring"
	case "moorings.waitlist_fee":
		return "Mooring waitlist fee"
	case "slips.seasonal_fee":
		return "Seasonal slip"
	case "slips.waitlist_fee":
		return "Slip waitlist fee"
	case "transient.night_rate":
		return "Transient berth"
	case "launch_ramp.fee":
		return "Launch ramp"
	default:
		trimmed := strings.TrimSpace(fallbackLabel)
		if trimmed != "" {
			return trimmed
		}
		return "Fee"
	}
}

func formatSummaryMoney(cents int64) string {
	neg := cents < 0
	if neg {
		cents = -cents
	}
	dollars := cents / 100
	rem := cents % 100
	s := formatIntWithCommas(dollars)
	if rem != 0 {
		s = fmt.Sprintf("%s.%02d", s, rem)
	}
	if neg {
		return "-$" + s
	}
	return "$" + s
}

func formatIntWithCommas(n int64) string {
	raw := fmt.Sprintf("%d", n)
	if len(raw) <= 3 {
		return raw
	}
	var b strings.Builder
	rem := len(raw) % 3
	if rem > 0 {
		b.WriteString(raw[:rem])
	}
	for i := rem; i < len(raw); i += 3 {
		if b.Len() > 0 {
			b.WriteByte(',')
		}
		b.WriteString(raw[i : i+3])
	}
	return b.String()
}
