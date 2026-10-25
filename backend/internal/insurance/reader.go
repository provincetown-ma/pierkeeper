// Package insurance reads a certificate of insurance (a PDF or a photo) into a draft of the
// policy form. The reading is done by a CertificateReader (Claude; a fake in tests); the
// service stores the file, keeps the limits, and normalizes the answer. The person confirms:
// nothing here writes a policy.
package insurance

import (
	"context"
	"errors"
)

// ErrUnreadable means the file could not be read as a certificate: a broken or encrypted
// PDF, a model error, a refusal, or an answer that was not valid JSON. The upload is kept.
var ErrUnreadable = errors.New("the certificate could not be read")

// Input is the file the model reads: a PDF (at most MaxPages pages) or one image.
type Input struct {
	Bytes       []byte
	ContentType string // application/pdf, image/jpeg, image/png, image/webp
}

// RawAnswer is the model's answer, the shape of the JSON schema in claude.go. A nil pointer
// is "not found". Money is whole dollars.
type RawAnswer struct {
	IsProofOfInsurance    bool     `json:"isProofOfInsurance"`
	InsuredName           *string  `json:"insuredName"`
	Provider              *string  `json:"provider"`
	PolicyNumber          *string  `json:"policyNumber"`
	EffectiveDate         *string  `json:"effectiveDate"`
	ExpiryDate            *string  `json:"expiryDate"`
	LiabilityLimitDollars *float64 `json:"liabilityLimitDollars"`
	VesselName            *string  `json:"vesselName"`
	HullID                *string  `json:"hullId"`
	AgentName             *string  `json:"agentName"`
	AgentPhone            *string  `json:"agentPhone"`
	AgentEmail            *string  `json:"agentEmail"`
	Warnings              []string `json:"warnings"`
}

// Usage is what the call cost, from the response.
type Usage struct{ InputTokens, OutputTokens int64 }

// CertificateReader reads one certificate. ErrUnreadable (wrapped) for a failed read.
type CertificateReader interface {
	Read(ctx context.Context, in Input) (RawAnswer, Usage, error)
}

// Fields is the normalized draft of the policy form. A nil pointer is "not found".
type Fields struct {
	InsuredName, Provider, PolicyNumber *string
	EffectiveDate, ExpiryDate           *string // YYYY-MM-DD
	LiabilityLimitCents                 *int64
	VesselName, HullID                  *string
	AgentName, AgentPhone, AgentEmail   *string
}

// Draft is what the person sees: the fields and the notes, or Readable false.
type Draft struct {
	Readable bool
	Fields   Fields
	Notes    []string
}

// FakeReader is the test double: it answers with Answer, or fails with Err.
type FakeReader struct {
	Answer RawAnswer
	Usage  Usage
	Err    error
	Calls  int
}

func (f *FakeReader) Read(_ context.Context, _ Input) (RawAnswer, Usage, error) {
	f.Calls++
	if f.Err != nil {
		return RawAnswer{}, Usage{}, f.Err
	}
	return f.Answer, f.Usage, nil
}
