package api

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/storage"
)

// failingRangeStore fails every read with err.
type failingRangeStore struct {
	nonRangeStoreStub
	err error
}

func (f failingRangeStore) Stat(context.Context, string) (storage.ObjectInfo, error) {
	return storage.ObjectInfo{}, f.err
}

func (f failingRangeStore) GetRange(context.Context, string, int64, int64) (io.ReadCloser, error) {
	return nil, f.err
}

// TestChartTileCanceledRequestIsNotAnError: the map cancels the request of a tile that it does
// not need any more. The read from object storage then fails with "context canceled". The
// handler must not log that at error level (an error line becomes a Sentry issue, as on
// staging on December 7, 2026). A failed read of a live request is still an error and a 500.
//
// The test replaces the slog default, so it is not parallel.
func TestChartTileCanceledRequestIsNotAnError(t *testing.T) {
	var logs bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelError})))
	t.Cleanup(func() { slog.SetDefault(prev) })

	get := func(ctx context.Context, storeErr error) *httptest.ResponseRecorder {
		srv := &Server{storage: failingRangeStore{err: storeErr}}
		req := httptest.NewRequest(http.MethodGet, "/tiles/protomaps-new-england.pmtiles", nil).WithContext(ctx)
		w := httptest.NewRecorder()
		newChartTileTestRouter(srv).ServeHTTP(w, req)
		return w
	}

	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	get(canceled, context.Canceled)
	if logs.Len() != 0 {
		t.Errorf("a canceled request logged an error: %s", logs.String())
	}

	w := get(context.Background(), errors.New("the bucket does not answer"))
	if w.Code != http.StatusInternalServerError {
		t.Errorf("failed read of a live request: status %d, want 500", w.Code)
	}
	if !strings.Contains(logs.String(), "chart tiles: stat object") || !strings.Contains(logs.String(), "the bucket does not answer") {
		t.Errorf("failed read of a live request: no error line with the cause, got %q", logs.String())
	}
}
