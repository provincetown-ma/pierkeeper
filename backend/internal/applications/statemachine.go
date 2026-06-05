// Package applications owns the mooring-application lifecycle: the explicit state
// machine, the seamless apply flow (atomic submit), and admin transitions.
package applications

// Lifecycle statuses.
const (
	StatusSubmitted   = "submitted"
	StatusUnderReview = "under_review"
	StatusApproved    = "approved"
	StatusProposed    = "proposed" // HM proposed a different location; awaiting applicant
	StatusGranted     = "granted"  // permit granted (mooring assigned); terminal success state
	StatusRejected    = "rejected"
	StatusWithdrawn   = "withdrawn"
)

// Application kinds.
const (
	KindPoint         = "point"
	KindClaimExisting = "claim_existing"
	KindClaimBox      = "claim_box"
)

// allowed[from][to] is the single source of truth for legal transitions.
var allowed = map[string]map[string]bool{
	StatusSubmitted:   {StatusUnderReview: true, StatusApproved: true, StatusProposed: true, StatusRejected: true, StatusWithdrawn: true},
	StatusUnderReview: {StatusApproved: true, StatusProposed: true, StatusRejected: true, StatusWithdrawn: true},
	StatusApproved:    {StatusGranted: true, StatusProposed: true, StatusRejected: true},
	StatusProposed:    {StatusGranted: true, StatusUnderReview: true, StatusRejected: true, StatusWithdrawn: true},
}

// CanTransition reports whether status `from` may move to `to`.
func CanTransition(from, to string) bool { return allowed[from][to] }
