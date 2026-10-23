package insurance

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/documents"
	"github.com/arelenglish/harbor_master/backend/internal/storage"
	"github.com/arelenglish/harbor_master/backend/internal/testutil"
)

// jpegBytes starts with the JPEG magic so http.DetectContentType says image/jpeg.
var jpegBytes = []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0, 1, 2, 3}

func newTestService(t *testing.T, reader CertificateReader) (*Service, uuid.UUID, *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	superDSN := testutil.RequirePostgis(t)
	if err := db.RunMigrations(superDSN); err != nil {
		t.Fatal(err)
	}
	superPool, err := pgxpool.New(ctx, superDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(superPool.Close)
	var iid uuid.UUID
	if err := superPool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('svc@x.test','active') RETURNING id`).Scan(&iid); err != nil {
		t.Fatal(err)
	}
	appPool, err := pgxpool.New(ctx, testutil.AppDSN(t, superDSN))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(appPool.Close)
	store := db.NewStore(appPool)
	blob, err := storage.New(config.Config{StagingDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewService(store, documents.NewService(store, blob), reader, "claude-test")
	return svc, iid, superPool
}

func TestExtractStoresReadsAndRecords(t *testing.T) {
	fake := &FakeReader{Answer: RawAnswer{IsProofOfInsurance: true, PolicyNumber: sp("POL0000001"), ExpiryDate: sp("2099-01-01")}, Usage: Usage{InputTokens: 9000, OutputTokens: 300}}
	svc, iid, pool := newTestService(t, fake)
	res, err := svc.Extract(context.Background(), iid, Upload{Filename: "coi.pdf", ContentType: "application/octet-stream", Bytes: minimalPDF(1)})
	if err != nil {
		t.Fatal(err)
	}
	if res.DocumentID == uuid.Nil || !res.Draft.Readable || *res.Draft.Fields.PolicyNumber != "POL0000001" {
		t.Fatalf("%+v", res)
	}
	var status, ct string
	var in, out int
	if err := pool.QueryRow(context.Background(), `SELECT status, input_tokens, output_tokens FROM insurance_extractions WHERE identity_id=$1`, iid).Scan(&status, &in, &out); err != nil {
		t.Fatal(err)
	}
	if status != "ok" || in != 9000 || out != 300 {
		t.Fatalf("row: %s %d %d", status, in, out)
	}
	// The stored document carries the DETECTED type, not the declared one.
	if err := pool.QueryRow(context.Background(), `SELECT content_type FROM documents WHERE id=$1`, res.DocumentID).Scan(&ct); err != nil || ct != "application/pdf" {
		t.Fatalf("stored content type %q (%v)", ct, err)
	}
}

func TestExtractFailedReadKeepsTheDocument(t *testing.T) {
	fake := &FakeReader{Err: errors.New("boom")}
	svc, iid, pool := newTestService(t, fake)
	res, err := svc.Extract(context.Background(), iid, Upload{Filename: "coi.pdf", ContentType: "application/pdf", Bytes: minimalPDF(1)})
	if err != nil {
		t.Fatalf("a failed read is a 200 draft, not an error: %v", err)
	}
	if res.Draft.Readable || res.DocumentID == uuid.Nil {
		t.Fatalf("%+v", res)
	}
	var status, e string
	if err := pool.QueryRow(context.Background(), `SELECT status, error FROM insurance_extractions WHERE identity_id=$1`, iid).Scan(&status, &e); err != nil {
		t.Fatal(err)
	}
	if status != "failed" || e == "" {
		t.Fatalf("row: %s %q", status, e)
	}
}

func TestExtractTrimNoteAndBrokenPDF(t *testing.T) {
	fake := &FakeReader{Answer: RawAnswer{IsProofOfInsurance: true}}
	svc, iid, pool := newTestService(t, fake)
	ctx := context.Background()
	res, err := svc.Extract(ctx, iid, Upload{Filename: "long.pdf", Bytes: minimalPDF(6)})
	if err != nil || !res.Draft.Readable || !hasNote(res.Draft, "first 4 pages") {
		t.Fatalf("a 6-page PDF is read with the trim note: %+v %v", res, err)
	}
	// A PDF header with garbage behind it: detected as a PDF, refused by pdfcpu → an
	// unreadable draft, the document kept, a failed row, and the reader never called.
	calls := fake.Calls
	res, err = svc.Extract(ctx, iid, Upload{Filename: "bad.pdf", Bytes: []byte("%PDF-1.4 not really a pdf")})
	if err != nil || res.Draft.Readable || res.DocumentID == uuid.Nil || fake.Calls != calls {
		t.Fatalf("broken pdf: %+v %v calls=%d", res, err, fake.Calls)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM insurance_extractions WHERE identity_id=$1 AND status='failed'`, iid).Scan(&n)
	if n != 1 {
		t.Fatalf("one failed row, got %d", n)
	}
}

func TestExtractRefusals(t *testing.T) {
	fake := &FakeReader{Answer: RawAnswer{IsProofOfInsurance: true}}
	svc, iid, pool := newTestService(t, fake)
	ctx := context.Background()
	// The declared type is ignored: these bytes are not a readable file.
	if _, err := svc.Extract(ctx, iid, Upload{Filename: "a.pdf", ContentType: "application/pdf", Bytes: []byte("hello")}); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("plain text declared as pdf: %v", err)
	}
	if _, err := svc.Extract(ctx, iid, Upload{Filename: "a.pdf", ContentType: "application/pdf", Bytes: make([]byte, MaxUploadBytes+1)}); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("too large: %v", err)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM documents`).Scan(&n)
	if n != 0 || fake.Calls != 0 {
		t.Fatalf("a refusal stores nothing and calls nothing: docs=%d calls=%d", n, fake.Calls)
	}
	// Five reads today → the sixth is refused, and no row is written for it.
	svc.Limits = Limits{PerPersonPerDay: 5, PerPersonPer30Days: 15, PerDeploymentPerDay: 0}
	for i := 0; i < 5; i++ {
		if _, err := svc.Extract(ctx, iid, Upload{Filename: "a.jpg", Bytes: jpegBytes}); err != nil {
			t.Fatal(err)
		}
	}
	var le *LimitError
	_, err := svc.Extract(ctx, iid, Upload{Filename: "a.jpg", Bytes: jpegBytes})
	if !errors.As(err, &le) || le.Kind != LimitPersonDay {
		t.Fatalf("sixth: %v", err)
	}
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM insurance_extractions WHERE identity_id=$1`, iid).Scan(&n)
	if n != 5 || fake.Calls != 5 {
		t.Fatalf("rows %d calls %d", n, fake.Calls)
	}
	// Backdate them a week: the day limit clears, the 30-day limit holds at 15.
	if _, err := pool.Exec(ctx, `UPDATE insurance_extractions SET created_at = now() - interval '7 days'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO insurance_extractions (identity_id, model, status, created_at)
		SELECT $1, 'm', 'ok', now() - interval '3 days' FROM generate_series(1, 10)`, iid); err != nil {
		t.Fatal(err)
	}
	_, err = svc.Extract(ctx, iid, Upload{Filename: "a.jpg", Bytes: jpegBytes})
	if !errors.As(err, &le) || le.Kind != LimitPersonMonth {
		t.Fatalf("month: %v", err)
	}
	// The deployment cap counts everyone.
	svc.Limits = Limits{PerPersonPerDay: 0, PerPersonPer30Days: 0, PerDeploymentPerDay: 1}
	if _, err := pool.Exec(ctx, `UPDATE insurance_extractions SET created_at = now() - interval '7 days'`); err != nil {
		t.Fatal(err)
	}
	var other uuid.UUID
	_ = pool.QueryRow(ctx, `INSERT INTO identities (email, status) VALUES ('other@x.test','active') RETURNING id`).Scan(&other)
	if _, err := pool.Exec(ctx, `INSERT INTO insurance_extractions (identity_id, model, status) VALUES ($1,'m','ok')`, other); err != nil {
		t.Fatal(err)
	}
	_, err = svc.Extract(ctx, iid, Upload{Filename: "a.jpg", Bytes: jpegBytes})
	if !errors.As(err, &le) || le.Kind != LimitDeployment {
		t.Fatalf("deployment: %v", err)
	}
}
