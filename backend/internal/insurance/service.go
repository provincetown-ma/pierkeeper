package insurance

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
)

// MaxUploadBytes is the size limit of a certificate upload (10 MB).
// A certificate is a few pages or one photo.
const MaxUploadBytes int64 = 10 << 20

// prepareTimeout is the time limit for the page count and the trim of one PDF.
const prepareTimeout = 10 * time.Second

var (
	ErrUnsupported = errors.New("unsupported certificate type")
	ErrTooLarge    = errors.New("certificate too large")
)

// readableTypes are the types the model accepts. The document store also accepts HEIC,
// but the model does not. The web accept list makes an iPhone convert HEIC to JPEG.
var readableTypes = map[string]bool{
	"application/pdf": true, "image/jpeg": true, "image/png": true, "image/webp": true,
}

// Upload is the file as received. ContentType is the type the browser declared.
// The service detects the real type from the bytes and ignores the declared type.
type Upload struct {
	Filename    string
	ContentType string
	Bytes       []byte
}

// Result is the stored certificate and the draft.
type Result struct {
	DocumentID uuid.UUID
	Draft      Draft
}

// Service reads certificates. It stores the file, applies the limits, calls the reader,
// records the call and normalizes the answer.
type Service struct {
	store  *db.Store
	docs   *documents.Service
	reader CertificateReader
	Model  string // recorded on each row
	Limits Limits
	now    func() time.Time
}

func NewService(store *db.Store, docs *documents.Service, reader CertificateReader, model string) *Service {
	return &Service{store: store, docs: docs, reader: reader, Model: model, Limits: DefaultLimits, now: time.Now}
}

// Extract checks the type and size, checks the limits, stores the file, trims it, reads it,
// records the call and normalizes the answer.
// A failed read is NOT an error. It returns an unreadable draft, keeps the document and
// records a "failed" row. Errors are only the refusals (ErrUnsupported, ErrTooLarge,
// *LimitError) and a failure to store the file. A refusal writes no document and no row.
func (s *Service) Extract(ctx context.Context, identityID uuid.UUID, up Upload) (Result, error) {
	if int64(len(up.Bytes)) > MaxUploadBytes {
		return Result{}, ErrTooLarge
	}
	ct := detectType(up.Bytes)
	if !readableTypes[ct] {
		return Result{}, ErrUnsupported
	}
	if k, err := s.checkLimits(ctx, identityID); err != nil {
		return Result{}, err
	} else if k != LimitNone {
		return Result{}, &LimitError{Kind: k}
	}
	doc, err := s.docs.Upload(ctx, identityID, nil, up.Filename, ct, int64(len(up.Bytes)), "", bytes.NewReader(up.Bytes))
	if err != nil {
		return Result{}, fmt.Errorf("store the certificate: %w", err)
	}
	res := Result{DocumentID: doc.ID}

	pctx, cancel := context.WithTimeout(ctx, prepareTimeout)
	modelBytes, trimmed, prepErr := PrepareForModel(pctx, up.Bytes, ct)
	cancel()
	if prepErr != nil {
		s.record(ctx, identityID, doc.ID, "failed", Usage{}, 0, prepErr)
		res.Draft = Unreadable()
		return res, nil
	}
	started := s.now()
	raw, usage, readErr := s.reader.Read(ctx, Input{Bytes: modelBytes, ContentType: ct})
	elapsed := s.now().Sub(started)
	if readErr != nil {
		s.record(ctx, identityID, doc.ID, "failed", usage, elapsed, readErr)
		res.Draft = Unreadable()
		return res, nil
	}
	s.record(ctx, identityID, doc.ID, "ok", usage, elapsed, nil)
	res.Draft = Normalize(raw, s.now().UTC())
	if trimmed {
		res.Draft.Notes = append(res.Draft.Notes, fmt.Sprintf("Only the first %d pages were read.", MaxPages))
	}
	return res, nil
}

// detectType names the file from its bytes. The type the browser declared is not trusted.
// http.DetectContentType knows PDF, JPEG, PNG and WebP.
func detectType(b []byte) string {
	ct := http.DetectContentType(b)
	if i := strings.IndexByte(ct, ';'); i >= 0 {
		ct = ct[:i]
	}
	return strings.TrimSpace(strings.ToLower(ct))
}

// checkLimits counts the reads of this person today and in 30 days, and the reads of everyone today.
func (s *Service) checkLimits(ctx context.Context, identityID uuid.UUID) (LimitKind, error) {
	q := s.store.Queries()
	now := s.now()
	day := pgtype.Timestamptz{Time: now.Add(-24 * time.Hour), Valid: true}
	month := pgtype.Timestamptz{Time: now.Add(-30 * 24 * time.Hour), Valid: true}
	personDay, err := q.CountInsuranceExtractionsForIdentitySince(ctx, gen.CountInsuranceExtractionsForIdentitySinceParams{IdentityID: identityID, Since: day})
	if err != nil {
		return LimitNone, err
	}
	personMonth, err := q.CountInsuranceExtractionsForIdentitySince(ctx, gen.CountInsuranceExtractionsForIdentitySinceParams{IdentityID: identityID, Since: month})
	if err != nil {
		return LimitNone, err
	}
	deployment, err := q.CountInsuranceExtractionsSince(ctx, day)
	if err != nil {
		return LimitNone, err
	}
	return s.Limits.Exceeded(personDay, personMonth, deployment), nil
}

// record writes the row for a call that reached the model, or that failed on the trim.
// The row is the record for the limits and the cost. The service logs a failure to write
// it and does not return the failure. It never logs the answer.
func (s *Service) record(ctx context.Context, identityID, docID uuid.UUID, status string, u Usage, elapsed time.Duration, cause error) {
	errText := ""
	if cause != nil {
		errText = cut(cause.Error(), 200)
		slog.Warn("insurance: certificate read failed", "identity", identityID, "document", docID, "error", cause)
	}
	_, err := s.store.Queries().InsertInsuranceExtraction(ctx, gen.InsertInsuranceExtractionParams{
		IdentityID: identityID, DocumentID: pgtype.UUID{Bytes: docID, Valid: true}, Model: s.Model, Status: status,
		InputTokens: int32(u.InputTokens), OutputTokens: int32(u.OutputTokens), DurationMs: int32(elapsed.Milliseconds()), Error: errText,
	})
	if err != nil {
		slog.Error("insurance: could not record the extraction", "error", err)
	}
}
