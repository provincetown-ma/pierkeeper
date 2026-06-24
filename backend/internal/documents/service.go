// Package documents manages uploaded files (driver's license, insurance, boat photo, …) referenced
// by `document` custom fields. Documents are GLOBAL + identity-owned (non-RLS, like vessels) —
// uploaded once, reused at every municipality the owner applies to. Bytes live in object storage
// (storage.Store); only metadata lives in the DB. A document is finalized (locked from deletion)
// once it becomes part of an approved permit's record (set at grant by the applications service).
package documents

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/storage"
)

// MaxUploadBytes caps a single uploaded document (25 MB) — documents are licenses/photos/PDFs, not
// the multi-hundred-MB rasters the ingest path handles.
const MaxUploadBytes int64 = 25 << 20

// allowedContentTypes is the baseline upload allowlist (PDFs + common images). Per-field
// acceptedTypes narrow this further where the document is attached to a field.
var allowedContentTypes = map[string]bool{
	"application/pdf": true,
	"image/jpeg":      true,
	"image/png":       true,
	"image/heic":      true,
	"image/webp":      true,
}

var (
	ErrTooLarge     = errors.New("document too large")
	ErrUnsupported  = errors.New("unsupported document type")
	ErrNotFound     = errors.New("document not found")
	ErrNotOwner     = errors.New("not the document owner")
	ErrFinalized    = errors.New("document is part of an approved permit and can't be deleted")
	ErrUploadFailed = errors.New("upload failed")
)

// Document is the read DTO for an uploaded document (metadata only; bytes are fetched separately).
type Document struct {
	ID               uuid.UUID  `json:"id"`
	IdentityID       uuid.UUID  `json:"-"`
	OriginalFilename string     `json:"originalFilename"`
	ContentType      string     `json:"contentType"`
	SizeBytes        int64      `json:"sizeBytes"`
	ExpiryDate       *string    `json:"expiryDate"`
	FinalizedAt      *time.Time `json:"finalizedAt"`
	CreatedAt        time.Time  `json:"createdAt"`
}

type Service struct {
	store *db.Store
	blob  storage.Store
}

func NewService(store *db.Store, blob storage.Store) *Service {
	return &Service{store: store, blob: blob}
}

// Upload streams a file to object storage and records a documents row owned by identityID. tenantID
// is set only for documents attached to a tenant-scoped permit application (nil → global). It
// enforces the size cap + baseline content-type allowlist. expiryDate is an optional YYYY-MM-DD.
func (s *Service) Upload(ctx context.Context, identityID uuid.UUID, tenantID *uuid.UUID, filename, contentType string, size int64, expiryDate string, r io.Reader) (Document, error) {
	if size > MaxUploadBytes {
		return Document{}, ErrTooLarge
	}
	contentType = strings.TrimSpace(strings.ToLower(contentType))
	if i := strings.IndexByte(contentType, ';'); i >= 0 { // strip "; charset=…"
		contentType = strings.TrimSpace(contentType[:i])
	}
	if !allowedContentTypes[contentType] {
		return Document{}, ErrUnsupported
	}
	key := "documents/" + identityID.String() + "/" + uuid.NewString()
	// Stream to storage. size may be -1 (unknown, chunked) → the Store handles it.
	if err := s.blob.Put(ctx, key, io.LimitReader(r, MaxUploadBytes+1), size); err != nil {
		return Document{}, fmt.Errorf("%w: %v", ErrUploadFailed, err)
	}
	var doc gen.Document
	err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		row, e := q.InsertDocument(ctx, gen.InsertDocumentParams{
			IdentityID: identityID, StorageKey: key, OriginalFilename: filename,
			ContentType: contentType, SizeBytes: size, TenantID: pgUUID(tenantID), ExpiryDate: pgDate(expiryDate),
		})
		doc = row
		return e
	})
	if err != nil {
		_ = s.blob.Delete(ctx, key) // best-effort: don't leak the object if the row failed
		return Document{}, err
	}
	return toDocument(doc), nil
}

// Open returns a document's metadata + an open reader for its bytes (the caller closes it).
// Authorization (owner or HM-with-access) is the handler's job — this is the raw read.
func (s *Service) Open(ctx context.Context, id uuid.UUID) (Document, io.ReadCloser, error) {
	doc, err := s.store.Queries().GetDocument(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Document{}, nil, ErrNotFound
	} else if err != nil {
		return Document{}, nil, err
	}
	rc, err := s.blob.Get(ctx, doc.StorageKey)
	if err != nil {
		return Document{}, nil, fmt.Errorf("read object: %w", err)
	}
	return toDocument(doc), rc, nil
}

// Meta returns just a document's metadata + its owner (for authorization decisions).
func (s *Service) Meta(ctx context.Context, id uuid.UUID) (Document, error) {
	doc, err := s.store.Queries().GetDocument(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Document{}, ErrNotFound
	} else if err != nil {
		return Document{}, err
	}
	return toDocument(doc), nil
}

// ReferencedInTenant reports whether the document is a value in any of the tenant's applications' or
// permits' field_values — the usage-link that authorizes an HM to view an applicant's document
// (the HM is not the owner). RLS-scoped, so it can't see another municipality's references.
func (s *Service) ReferencedInTenant(ctx context.Context, tenantID, id uuid.UUID) (bool, error) {
	var referenced bool
	err := s.store.WithTenantTx(ctx, tenantID, func(q *gen.Queries) error {
		ok, e := q.DocumentReferencedInTenant(ctx, id.String())
		referenced = ok
		return e
	})
	return referenced, err
}

// Delete removes a document the caller owns, refused once finalized (part of an approved record).
// ErrNotFound (unknown), ErrNotOwner (someone else's), ErrFinalized (locked).
func (s *Service) Delete(ctx context.Context, id, identityID uuid.UUID) error {
	doc, err := s.store.Queries().GetDocument(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	} else if err != nil {
		return err
	}
	if doc.IdentityID != identityID {
		return ErrNotOwner
	}
	if doc.FinalizedAt.Valid {
		return ErrFinalized
	}
	// Guarded delete (owner + not finalized) inside a tx; then drop the object.
	if err := s.store.WithTx(ctx, func(q *gen.Queries) error {
		n, e := q.DeleteDocumentOwned(ctx, gen.DeleteDocumentOwnedParams{ID: id, IdentityID: identityID})
		if e != nil {
			return e
		}
		if n == 0 {
			return ErrFinalized // raced into finalized
		}
		return nil
	}); err != nil {
		return err
	}
	_ = s.blob.Delete(ctx, doc.StorageKey) // best-effort
	return nil
}

// Finalize locks the given documents from deletion (called at grant for the docs an approved
// application relied on). Idempotent; no-op on an empty list. Runs inside the caller's tx via q.
func Finalize(ctx context.Context, q *gen.Queries, ids []uuid.UUID) error {
	if len(ids) == 0 {
		return nil
	}
	return q.FinalizeDocuments(ctx, ids)
}

// --- helpers ---

func toDocument(d gen.Document) Document {
	out := Document{
		ID: d.ID, IdentityID: d.IdentityID, OriginalFilename: d.OriginalFilename,
		ContentType: d.ContentType, SizeBytes: d.SizeBytes, CreatedAt: d.CreatedAt.Time,
	}
	if d.ExpiryDate.Valid {
		s := d.ExpiryDate.Time.Format("2006-01-02")
		out.ExpiryDate = &s
	}
	if d.FinalizedAt.Valid {
		t := d.FinalizedAt.Time
		out.FinalizedAt = &t
	}
	return out
}

func pgUUID(p *uuid.UUID) pgtype.UUID {
	if p == nil {
		return pgtype.UUID{}
	}
	return pgtype.UUID{Bytes: *p, Valid: true}
}

func pgDate(s string) pgtype.Date {
	s = strings.TrimSpace(s)
	if s == "" {
		return pgtype.Date{}
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return pgtype.Date{}
	}
	return pgtype.Date{Time: t, Valid: true}
}
