package api

import (
	"errors"
	"io"
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/insurance"
)

// handleInsuranceExtract (RequireTenant + RequireAuth) reads a multipart `file` (a PDF or a
// photo of a certificate of insurance), stores it as the caller's document, reads the policy
// details with the certificate reader, and answers the draft (InsuranceExtraction). Nothing is
// saved: the person confirms with the policy routes. Hand-mounted (multipart), like /documents.
// Refusals are ErrorResponse with the field (convention #9): 503 off, 415 type, 413 size,
// 429 a limit. A read that fails is a 200 with readable=false.
func (s *Server) handleInsuranceExtract(w http.ResponseWriter, r *http.Request) {
	if s.extraction == nil {
		writeAPIErrorField(w, http.StatusServiceUnavailable, "Certificate reading is not set up on this site. Type the details.", "file")
		return
	}
	id, ok := auth.IdentityFrom(r.Context())
	if !ok {
		writeAPIError(w, http.StatusUnauthorized, "Sign in first.")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, insurance.MaxUploadBytes+(1<<20))
	mr, err := r.MultipartReader()
	if err != nil {
		writeAPIErrorField(w, http.StatusBadRequest, "Send the certificate as a file.", "file")
		return
	}
	var filename string
	var buf []byte
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			if tooLarge(err) {
				writeAPIErrorField(w, http.StatusRequestEntityTooLarge, "The file is too large (10 MB at most).", "file")
				return
			}
			writeAPIErrorField(w, http.StatusBadRequest, "Send the certificate as a file.", "file")
			return
		}
		if part.FormName() != "file" {
			part.Close()
			continue
		}
		filename = part.FileName()
		b, e := io.ReadAll(io.LimitReader(part, insurance.MaxUploadBytes+1))
		part.Close()
		if e != nil {
			if tooLarge(e) {
				writeAPIErrorField(w, http.StatusRequestEntityTooLarge, "The file is too large (10 MB at most).", "file")
				return
			}
			writeAPIErrorField(w, http.StatusBadRequest, "The file could not be read.", "file")
			return
		}
		buf = b
	}
	if len(buf) == 0 {
		writeAPIErrorField(w, http.StatusBadRequest, "Choose a file.", "file")
		return
	}
	res, err := s.extraction.Extract(r.Context(), id.IdentityID, insurance.Upload{Filename: filename, Bytes: buf})
	var le *insurance.LimitError
	switch {
	case errors.Is(err, insurance.ErrUnsupported):
		writeAPIErrorField(w, http.StatusUnsupportedMediaType, "Use a PDF, JPEG or PNG.", "file")
		return
	case errors.Is(err, insurance.ErrTooLarge):
		writeAPIErrorField(w, http.StatusRequestEntityTooLarge, "The file is too large (10 MB at most).", "file")
		return
	case errors.As(err, &le):
		writeAPIErrorField(w, http.StatusTooManyRequests, le.Error(), "file")
		return
	case err != nil:
		slog.Error("insurance: extract failed", "req", middleware.GetReqID(r.Context()), "error", err)
		writeAPIError(w, http.StatusInternalServerError, "Something went wrong. Please try again.")
		return
	}
	s.recordPersonal(r.Context(), "insurance.certificate_read", nil, "", "uploaded an insurance certificate",
		map[string]any{"documentId": res.DocumentID, "readable": res.Draft.Readable})
	writeJSON(w, http.StatusOK, extractionToAPI(res))
}

// The answer shapes mirror the InsuranceExtraction schemas in openapi.yaml. The generator
// skips them (no operation lists this hand-mounted route), so they are written here.
type insuranceExtractionFields struct {
	InsuredName         *string `json:"insuredName"`
	Provider            *string `json:"provider"`
	PolicyNumber        *string `json:"policyNumber"`
	EffectiveDate       *string `json:"effectiveDate"`
	ExpiryDate          *string `json:"expiryDate"`
	LiabilityLimitCents *int64  `json:"liabilityLimitCents"`
	VesselName          *string `json:"vesselName"`
	HullId              *string `json:"hullId"`
	AgentName           *string `json:"agentName"`
	AgentPhone          *string `json:"agentPhone"`
	AgentEmail          *string `json:"agentEmail"`
}

type insuranceExtraction struct {
	DocumentId uuid.UUID                 `json:"documentId"`
	Readable   bool                      `json:"readable"`
	Fields     insuranceExtractionFields `json:"fields"`
	Notes      []string                  `json:"notes"`
}

func extractionToAPI(res insurance.Result) insuranceExtraction {
	f := res.Draft.Fields
	notes := res.Draft.Notes
	if notes == nil {
		notes = []string{}
	}
	return insuranceExtraction{
		DocumentId: res.DocumentID,
		Readable:   res.Draft.Readable,
		Notes:      notes,
		Fields: insuranceExtractionFields{
			InsuredName: f.InsuredName, Provider: f.Provider, PolicyNumber: f.PolicyNumber,
			EffectiveDate: f.EffectiveDate, ExpiryDate: f.ExpiryDate,
			LiabilityLimitCents: f.LiabilityLimitCents,
			VesselName:          f.VesselName, HullId: f.HullID,
			AgentName: f.AgentName, AgentPhone: f.AgentPhone, AgentEmail: f.AgentEmail,
		},
	}
}
