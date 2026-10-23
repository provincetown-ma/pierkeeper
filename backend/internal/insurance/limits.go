package insurance

// Limits bound how many certificates are read. A person rarely needs more than one or two a
// year; the limits are a cost bound, not a security rule. 0 for the deployment = no cap.
type Limits struct {
	PerPersonPerDay     int
	PerPersonPer30Days  int
	PerDeploymentPerDay int
}

// DefaultLimits is the spec's table: 5 a day and 15 in 30 days per person, 200 a day for the
// whole deployment (INSURANCE_EXTRACTION_DAILY_CAP).
var DefaultLimits = Limits{PerPersonPerDay: 5, PerPersonPer30Days: 15, PerDeploymentPerDay: 200}

// LimitKind says which limit a request hit.
type LimitKind int

const (
	LimitNone LimitKind = iota
	LimitPersonDay
	LimitPersonMonth
	LimitDeployment
)

// Exceeded compares the counts so far (this person today, this person in 30 days, everyone
// today) with the limits. The person's limits are checked first, so the message names the
// person's own use when both apply.
func (l Limits) Exceeded(personDay, personMonth, deploymentDay int64) LimitKind {
	switch {
	case l.PerPersonPerDay > 0 && personDay >= int64(l.PerPersonPerDay):
		return LimitPersonDay
	case l.PerPersonPer30Days > 0 && personMonth >= int64(l.PerPersonPer30Days):
		return LimitPersonMonth
	case l.PerDeploymentPerDay > 0 && deploymentDay >= int64(l.PerDeploymentPerDay):
		return LimitDeployment
	}
	return LimitNone
}

// LimitMessage is the sentence the person reads (convention #9).
func LimitMessage(k LimitKind) string {
	switch k {
	case LimitPersonDay:
		return "You have reached today's limit for reading certificates. Type the details, or try again tomorrow."
	case LimitPersonMonth:
		return "You have reached the limit for reading certificates in the last 30 days. Type the details."
	case LimitDeployment:
		return "Certificate reading is busy today. Type the details, or try again tomorrow."
	}
	return ""
}

// LimitError is the refusal a handler maps to 429.
type LimitError struct{ Kind LimitKind }

func (e *LimitError) Error() string { return LimitMessage(e.Kind) }
