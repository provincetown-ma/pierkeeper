// Package authorityfacts stores, validates, approves, and compares typed facts
// with sources for every New England town (#424).
// These tables (authority_fields, authority_facts) are platform data with no tenant_id
// and no RLS; all database operations use store.Queries() or store.WithTx, never WithTenantTx.
package authorityfacts

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
)

// Sentinel errors for callers and HTTP mapping.
var (
	ErrFieldNotFound     = errors.New("authorityfacts: field not found")
	ErrFactNotFound      = errors.New("authorityfacts: fact not found")
	ErrTownNotFound      = errors.New("authorityfacts: town not found")
	ErrFieldExists       = errors.New("authorityfacts: field already exists")
	ErrFieldNotApproved  = errors.New("authorityfacts: field must be approved before approving facts")
	ErrInvalidTransition = errors.New("authorityfacts: invalid state transition")
	ErrNotSeasonalRate   = errors.New("authorityfacts: rate period is not seasonal")
	ErrCustomerAuthority = errors.New("authorityfacts: customer authority does not accept research submissions")
)

// Refusal is a deterministic validation or rule refusal (400/409).
// Message is safe to show; Field names the rejected input field.
type Refusal struct {
	Status  int
	Field   string
	Message string
}

func (r *Refusal) Error() string { return r.Message }

func bad(field, msg string) error {
	return &Refusal{Status: http.StatusBadRequest, Field: field, Message: msg}
}

func conflict(field, msg string) error {
	return &Refusal{Status: http.StatusConflict, Field: field, Message: msg}
}

// Allowed enums matching migration 0140 CHECK constraints.
const (
	GroupOffice     = "office"
	GroupMoorings   = "moorings"
	GroupSlips      = "slips"
	GroupTransient  = "transient"
	GroupLaunchRamp = "launch_ramp"
	GroupLinks      = "links"

	TypeText      = "text"
	TypeLink      = "link"
	TypePhone     = "phone"
	TypeEmail     = "email"
	TypeBoolean   = "boolean"
	TypeNumber    = "number"
	TypeDateRange = "date_range"
	TypeRate      = "rate"

	FieldStateProposed = "proposed"
	FieldStateApproved = "approved"
	FieldStateRejected = "rejected"

	FactStateProposed   = "proposed"
	FactStateApproved   = "approved"
	FactStateRejected   = "rejected"
	FactStateSuperseded = "superseded"

	SourceOfficial     = "official"
	SourceState        = "state"
	SourceVendorPortal = "vendor_portal"

	ResidencyResident    = "resident"
	ResidencyNonResident = "non_resident"
	ResidencyTaxpayer    = "taxpayer"
	ResidencyNonTaxpayer = "non_taxpayer"

	VesselPowerboat = "powerboat"
	VesselSailboat  = "sailboat"
	VesselDinghy    = "dinghy"
	VesselKayak     = "kayak"
	VesselPWC       = "pwc"
	VesselOther     = "other"

	UseRecreational = "recreational"
	UseCommercial   = "commercial"

	PeriodSeason = "season"
	PeriodYear   = "year"
	PeriodMonth  = "month"
	PeriodWeek   = "week"
	PeriodNight  = "night"
	PeriodHour   = "hour"
	PeriodOnce   = "once"

	BasisPerVessel = "per_vessel"
	BasisPerFoot   = "per_foot"
)

var (
	GroupKeys   = []string{GroupOffice, GroupMoorings, GroupSlips, GroupTransient, GroupLaunchRamp, GroupLinks}
	ValueTypes  = []string{TypeText, TypeLink, TypePhone, TypeEmail, TypeBoolean, TypeNumber, TypeDateRange, TypeRate}
	FieldStates = []string{FieldStateProposed, FieldStateApproved, FieldStateRejected}
	FactStates  = []string{FactStateProposed, FactStateApproved, FactStateRejected, FactStateSuperseded}
	SourceKinds = []string{SourceOfficial, SourceState, SourceVendorPortal}
	Residencies = []string{ResidencyResident, ResidencyNonResident, ResidencyTaxpayer, ResidencyNonTaxpayer}
	VesselTypes = []string{VesselPowerboat, VesselSailboat, VesselDinghy, VesselKayak, VesselPWC, VesselOther}
	Uses        = []string{UseRecreational, UseCommercial}
	RatePeriods = []string{PeriodSeason, PeriodYear, PeriodMonth, PeriodWeek, PeriodNight, PeriodHour, PeriodOnce}
	RateBases   = []string{BasisPerVessel, BasisPerFoot}
)

const (
	MaxLabelLength    = 120
	MaxUnitLength     = 40
	MaxTextLength     = 2000
	MaxURLLength      = 2000
	MaxQuoteLength    = 300
	MaxLocationLength = 120
	MaxNotesLength    = 5000
	DefaultQueueLimit = 20
	MaxQueueLimit     = 100
)

// Actor identifies the user or agent performing a mutation (recorded in audit and fact rows).
type Actor struct {
	ID    uuid.UUID
	Name  string
	KeyID uuid.UUID
}

// DateRangeValue is the typed JSON value for value_type = "date_range".
// Start and End use either YYYY-MM-DD or MM-DD format, with Start <= End.
type DateRangeValue struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

// RateValue is the typed JSON value for value_type = "rate".
type RateValue struct {
	AmountCents       int64    `json:"amount_cents"`
	Period            string   `json:"period"`
	Basis             string   `json:"basis"`
	BaseLengthFt      *float64 `json:"base_length_ft,omitempty"`
	OverageCentsPerFt *int64   `json:"overage_cents_per_ft,omitempty"`
	MinimumCents      *int64   `json:"minimum_cents,omitempty"`
}

// Qualifiers narrows a fact to a specific slot within (town_geoid, field_key).
type Qualifiers struct {
	Residency   string   `json:"residency,omitempty"`
	VesselType  string   `json:"vessel_type,omitempty"`
	Use         string   `json:"use,omitempty"`
	MinLengthFt *float64 `json:"min_length_ft,omitempty"`
	MaxLengthFt *float64 `json:"max_length_ft,omitempty"`
	Location    string   `json:"location,omitempty"`
}

// ProposeFieldInput creates a new field definition in the proposed state.
type ProposeFieldInput struct {
	Key        string
	Label      string
	GroupKey   string
	ValueType  string
	Unit       *string
	IsPublic   bool
	Comparable bool
	SortOrder  int32
}

// ProposeFactInput creates a new fact in the proposed state.
type ProposeFactInput struct {
	TownGeoid       string
	FieldKey        string
	Value           json.RawMessage
	Qualifiers      json.RawMessage
	DisplayOrder    int32
	SourceURL       string
	SourceKind      string
	LinkedFromURL   *string
	Quote           string
	ReadAt          *time.Time
	LastConfirmedAt *time.Time
	Confidence      *float64
}

// ApproveFactInput approves a proposed fact, optionally editing value, qualifiers, or source.
type ApproveFactInput struct {
	Value         json.RawMessage
	Qualifiers    json.RawMessage
	DisplayOrder  *int32
	SourceURL     *string
	SourceKind    *string
	LinkedFromURL *string
	Quote         *string
	Confidence    *float64
	AutoApproved  bool
}

// ListFieldsFilter narrows ListFields.
type ListFieldsFilter struct {
	State      *string
	GroupKey   *string
	OnlyPublic *bool
}

// ListTownFactsFilter narrows ListTownFacts.
type ListTownFactsFilter struct {
	State      *string
	GroupKey   *string
	FieldKey   *string
	OnlyPublic *bool
}

// ListFactsFilter narrows ListFacts.
type ListFactsFilter struct {
	TownGeoid *string
	FieldKey  *string
	GroupKey  *string
	State     *string
}

// ReferenceVessel defines the target vessel attributes for rate comparison.
type ReferenceVessel struct {
	LengthFt   float64
	Residency  string
	VesselType string
	Use        string
	Seasonal   bool
}

// PricedOption represents one approved rate fact that matches a ReferenceVessel.
type PricedOption struct {
	FactID      uuid.UUID       `json:"factId"`
	TownGeoid   string          `json:"townGeoid"`
	TownName    string          `json:"townName,omitempty"`
	TownState   string          `json:"townState,omitempty"`
	FieldKey    string          `json:"fieldKey"`
	Rate        RateValue       `json:"rate"`
	Qualifiers  Qualifiers      `json:"qualifiers"`
	PriceCents  int64           `json:"priceCents"`
	SourceURL   string          `json:"sourceUrl"`
	ValueRaw    json.RawMessage `json:"value"`
	DisplayOrder int32          `json:"displayOrder"`
}

// ComparisonResult holds all matching priced options and the lowest price in cents.
type ComparisonResult struct {
	Options          []PricedOption `json:"options"`
	LowestPriceCents *int64         `json:"lowestPriceCents"`
}
