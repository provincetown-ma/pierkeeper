package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

// handleDocumentUpload (RequireAuth) streams a multipart `file` (plus an optional `expiryDate`
// field) into object storage and records an identity-owned documents row. Documents are small
// (≤25 MB), so the file part is buffered to get an accurate size + sniffed content-type. Returns
// the Document JSON. Hand-mounted (multipart) rather than via the strict gen.
func (s *Server) handleDocumentUpload(w http.ResponseWriter, r *http.Request) {
	id, ok := auth.IdentityFrom(r.Context())
	if !ok {
		http.Error(w, "not authenticated", http.StatusUnauthorized)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, documents.MaxUploadBytes+(1<<20)) // file + small fields
	mr, err := r.MultipartReader()
	if err != nil {
		http.Error(w, "invalid multipart form", http.StatusBadRequest)
		return
	}
	var expiryDate, filename, contentType string
	var buf []byte
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			if tooLarge(err) {
				http.Error(w, "file too large", http.StatusRequestEntityTooLarge)
				return
			}
			http.Error(w, "invalid multipart form", http.StatusBadRequest)
			return
		}
		switch part.FormName() {
		case "expiryDate":
			b, _ := io.ReadAll(io.LimitReader(part, 1<<10))
			expiryDate = strings.TrimSpace(string(b))
			part.Close()
		case "file":
			filename = part.FileName()
			contentType = part.Header.Get("Content-Type")
			b, e := io.ReadAll(io.LimitReader(part, documents.MaxUploadBytes+1))
			part.Close()
			if e != nil {
				if tooLarge(e) {
					http.Error(w, "file too large", http.StatusRequestEntityTooLarge)
					return
				}
				http.Error(w, "read failed", http.StatusBadRequest)
				return
			}
			buf = b
		default:
			part.Close()
		}
	}
	if len(buf) == 0 {
		http.Error(w, "no file", http.StatusBadRequest)
		return
	}
	if int64(len(buf)) > documents.MaxUploadBytes {
		http.Error(w, "file too large", http.StatusRequestEntityTooLarge)
		return
	}
	doc, err := s.documents.Upload(r.Context(), id.IdentityID, nil, filename, contentType, int64(len(buf)), expiryDate, bytes.NewReader(buf))
	switch {
	case errors.Is(err, documents.ErrTooLarge):
		http.Error(w, "file too large", http.StatusRequestEntityTooLarge)
		return
	case errors.Is(err, documents.ErrUnsupported):
		http.Error(w, "unsupported file type", http.StatusUnsupportedMediaType)
		return
	case err != nil:
		http.Error(w, "upload failed", http.StatusInternalServerError)
		return
	}
	s.recordPersonal(r.Context(), "document.uploaded", nil, "", "uploaded the document "+feed.Or(filename, "(no name)"),
		map[string]any{"documentId": doc.ID, "contentType": contentType})
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(doc)
}

// handleDocumentDownload (RequireAuth) streams a document's bytes to its owner. (HM usage-link
// access is added when the review surfaces need it.) 404 if unknown; 403 if not the owner.
func (s *Server) handleDocumentDownload(w http.ResponseWriter, r *http.Request) {
	id, ok := auth.IdentityFrom(r.Context())
	if !ok {
		http.Error(w, "not authenticated", http.StatusUnauthorized)
		return
	}
	docID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	meta, err := s.documents.Meta(r.Context(), docID)
	if errors.Is(err, documents.ErrNotFound) {
		http.Error(w, "not found", http.StatusNotFound)
		return
	} else if err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	if !canAccessDocument(id, meta) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	doc, rc, err := s.documents.Open(r.Context(), docID)
	if err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	defer rc.Close()
	w.Header().Set("Content-Type", doc.ContentType)
	w.Header().Set("Content-Disposition", "inline; filename=\""+sanitizeFilename(doc.OriginalFilename)+"\"")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = io.Copy(w, rc)
}

// handleAdminDocumentDownload (RequireAdmin) streams a document to the harbormaster via the
// usage-link: the document must be referenced by an application or permit at the HM's tenant. 404
// (not 403) when unknown OR not referenced here, so it never leaks another municipality's documents.
func (s *Server) handleAdminDocumentDownload(w http.ResponseWriter, r *http.Request) {
	t, ok := tenancy.FromContext(r.Context())
	if !ok {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	docID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	referenced, err := s.documents.ReferencedInTenant(r.Context(), t.ID, docID)
	if err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	if !referenced {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	doc, rc, err := s.documents.Open(r.Context(), docID)
	if errors.Is(err, documents.ErrNotFound) {
		http.Error(w, "not found", http.StatusNotFound)
		return
	} else if err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	defer rc.Close()
	w.Header().Set("Content-Type", doc.ContentType)
	w.Header().Set("Content-Disposition", "inline; filename=\""+sanitizeFilename(doc.OriginalFilename)+"\"")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = io.Copy(w, rc)
}

// handleDocumentDelete (RequireAuth) lets the owner remove a document until it's finalized (part of
// an approved permit's record). 204 ok; 404 unknown; 403 not owner; 409 finalized.
func (s *Server) handleDocumentDelete(w http.ResponseWriter, r *http.Request) {
	id, ok := auth.IdentityFrom(r.Context())
	if !ok {
		http.Error(w, "not authenticated", http.StatusUnauthorized)
		return
	}
	docID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	name := ""
	if meta, e := s.documents.Meta(r.Context(), docID); e == nil {
		name = meta.OriginalFilename
	}
	switch err := s.documents.Delete(r.Context(), docID, id.IdentityID); {
	case errors.Is(err, documents.ErrNotFound):
		http.Error(w, "not found", http.StatusNotFound)
	case errors.Is(err, documents.ErrNotOwner):
		http.Error(w, "forbidden", http.StatusForbidden)
	case errors.Is(err, documents.ErrFinalized):
		http.Error(w, "part of an approved permit", http.StatusConflict)
	case err != nil:
		http.Error(w, "error", http.StatusInternalServerError)
	default:
		s.recordPersonal(r.Context(), "document.removed", nil, "", "removed the document "+feed.Or(name, "(no name)"),
			map[string]any{"documentId": docID})
		w.WriteHeader(http.StatusNoContent)
	}
}

// canAccessDocument authorizes a document read: the owner always; (HM usage-link access TBD).
func canAccessDocument(id *auth.Identity, meta documents.Document) bool {
	return id.IdentityID == meta.IdentityID
}

func tooLarge(err error) bool {
	var mbe *http.MaxBytesError
	return errors.As(err, &mbe)
}

func sanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "\"", "")
	name = strings.ReplaceAll(name, "\n", "")
	name = strings.ReplaceAll(name, "\r", "")
	if name == "" {
		return "document"
	}
	return name
}
