package tenancy

import "encoding/json"

// Authority tiers and default per-transaction fee pricing.
const (
	TierFree     = "free"
	TierStandard = "standard"
	TierCustom   = "custom"

	DefaultTransactionFeeCents int32 = 100
)

// Features controls which capabilities an Authority enables.
type Features struct {
	Chart     bool `json:"chart"`
	TownSheet bool `json:"townSheet"`
	Messaging bool `json:"messaging"`
	Waitlists bool `json:"waitlists"`
	Permits   bool `json:"permits"`
}

// DefaultActiveFeatures returns the default free-tier feature set for an activated Authority.
func DefaultActiveFeatures() Features {
	return Features{
		Chart:     true,
		TownSheet: true,
		Messaging: true,
		Waitlists: true,
		Permits:   true,
	}
}

// DefaultListedFeatures returns the feature set for a non-activated listed town.
func DefaultListedFeatures() Features {
	return Features{
		Chart:     true,
		TownSheet: true,
		Messaging: false,
		Waitlists: false,
		Permits:   false,
	}
}

// ValidTier reports whether tier is an allowed Authority tier.
func ValidTier(tier string) bool {
	switch tier {
	case TierFree, TierStandard, TierCustom:
		return true
	default:
		return false
	}
}

// ParseFeatures decodes a JSONB features object and defaults missing keys to true.
func ParseFeatures(raw []byte) Features {
	f := DefaultActiveFeatures()
	if len(raw) == 0 {
		return f
	}
	_ = json.Unmarshal(raw, &f)
	return f
}
