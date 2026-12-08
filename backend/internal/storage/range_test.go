package storage

import (
	"context"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
)

type plainStoreStub struct{}

func (plainStoreStub) Put(context.Context, string, io.Reader, int64) error { return nil }
func (plainStoreStub) Get(context.Context, string) (io.ReadCloser, error) {
	return io.NopCloser(strings.NewReader("")), nil
}
func (plainStoreStub) Delete(context.Context, string) error { return nil }

// TestFSStoreStatAndGetRange verifies Stat metadata and inclusive GetRange byte slices.
func TestFSStoreStatAndGetRange(t *testing.T) {
	ctx := context.Background()
	s, err := newFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("newFSStore: %v", err)
	}
	rs, ok := s.(RangeStore)
	if !ok {
		t.Fatalf("fsStore does not implement RangeStore")
	}

	const key = "chart-tiles/shoals-new-england.pmtiles"
	const payload = "0123456789abcdef"
	if err := rs.Put(ctx, key, strings.NewReader(payload), int64(len(payload))); err != nil {
		t.Fatalf("Put: %v", err)
	}

	info1, err := rs.Stat(ctx, key)
	if err != nil {
		t.Fatalf("Stat: %v", err)
	}
	if info1.Size != int64(len(payload)) {
		t.Fatalf("Size = %d, want %d", info1.Size, len(payload))
	}
	if !strings.HasPrefix(info1.ETag, `"`) || !strings.HasSuffix(info1.ETag, `"`) || len(info1.ETag) < 3 {
		t.Fatalf("ETag = %q, want quoted non-empty string", info1.ETag)
	}
	if info1.ModTime.IsZero() {
		t.Fatal("ModTime is zero, want non-zero")
	}

	info2, err := rs.Stat(ctx, key)
	if err != nil {
		t.Fatalf("Stat second call: %v", err)
	}
	if info2.ETag != info1.ETag {
		t.Fatalf("ETag changed across Stat calls: %q != %q", info2.ETag, info1.ETag)
	}

	cases := []struct {
		name  string
		start int64
		end   int64
		want  string
	}{
		{name: "head", start: 0, end: 3, want: "0123"},
		{name: "middle", start: 4, end: 9, want: "456789"},
		{name: "single byte", start: 10, end: 10, want: "a"},
		{name: "tail beyond eof", start: 12, end: 99, want: "cdef"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rc, err := rs.GetRange(ctx, key, tc.start, tc.end)
			if err != nil {
				t.Fatalf("GetRange(%d, %d): %v", tc.start, tc.end, err)
			}
			got, readErr := io.ReadAll(rc)
			closeErr := rc.Close()
			if readErr != nil {
				t.Fatalf("ReadAll: %v", readErr)
			}
			if closeErr != nil {
				t.Fatalf("Close: %v", closeErr)
			}
			if string(got) != tc.want {
				t.Fatalf("GetRange(%d, %d) = %q, want %q", tc.start, tc.end, got, tc.want)
			}
		})
	}
}

// TestFSStoreRangeErrors verifies missing-object and invalid-bound errors on Stat and GetRange.
func TestFSStoreRangeErrors(t *testing.T) {
	ctx := context.Background()
	s, err := newFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("newFSStore: %v", err)
	}
	rs := s.(RangeStore)

	const missing = "chart-tiles/missing.pmtiles"
	if _, err := rs.Stat(ctx, missing); !os.IsNotExist(err) {
		t.Fatalf("Stat(missing) err = %v, want os.IsNotExist", err)
	}
	if _, err := rs.GetRange(ctx, missing, 0, 5); !os.IsNotExist(err) {
		t.Fatalf("GetRange(missing) err = %v, want os.IsNotExist", err)
	}

	const key = "chart-tiles/present.pmtiles"
	if err := rs.Put(ctx, key, strings.NewReader("abcdef"), 6); err != nil {
		t.Fatalf("Put: %v", err)
	}
	for _, bounds := range [][2]int64{{-1, 2}, {4, 2}, {0, 1<<63 - 1}} {
		if _, err := rs.GetRange(ctx, key, bounds[0], bounds[1]); err == nil {
			t.Fatalf("GetRange(%d, %d): want error, got nil", bounds[0], bounds[1])
		}
	}
}

// TestNoDeleteForwardsRangeStore verifies NoDelete forwards Stat and GetRange and rejects unsupported stores.
func TestNoDeleteForwardsRangeStore(t *testing.T) {
	ctx := context.Background()
	base, err := newFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("newFSStore: %v", err)
	}
	wrapped := NoDelete(base)
	rs, ok := wrapped.(RangeStore)
	if !ok {
		t.Fatalf("NoDelete(fsStore) does not implement RangeStore")
	}

	const key = "chart-tiles/protomaps-new-england.pmtiles"
	if err := rs.Put(ctx, key, strings.NewReader("pmtiles-bytes"), 13); err != nil {
		t.Fatalf("Put: %v", err)
	}

	info, err := rs.Stat(ctx, key)
	if err != nil {
		t.Fatalf("Stat: %v", err)
	}
	if info.Size != 13 {
		t.Fatalf("Size = %d, want 13", info.Size)
	}

	rc, err := rs.GetRange(ctx, key, 2, 6)
	if err != nil {
		t.Fatalf("GetRange: %v", err)
	}
	got, err := io.ReadAll(rc)
	_ = rc.Close()
	if err != nil {
		t.Fatalf("ReadAll: %v", err)
	}
	if string(got) != "tiles" {
		t.Fatalf("GetRange = %q, want %q", got, "tiles")
	}

	if err := rs.Delete(ctx, key); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, err := rs.Stat(ctx, key); err != nil {
		t.Fatalf("Stat after NoDelete.Delete: %v", err)
	}

	unsupported := NoDelete(plainStoreStub{}).(RangeStore)
	if _, err := unsupported.Stat(ctx, key); !errors.Is(err, errRangeUnsupported) {
		t.Fatalf("unsupported Stat err = %v, want %v", err, errRangeUnsupported)
	}
	if _, err := unsupported.GetRange(ctx, key, 0, 1); !errors.Is(err, errRangeUnsupported) {
		t.Fatalf("unsupported GetRange err = %v, want %v", err, errRangeUnsupported)
	}
}
