package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net/http/httptest"
	"testing"
	"time"
)

func TestTownsCacheBuildsAtMostOncePerMinute(t *testing.T) {
	ctx := context.Background()
	c := newTownsCache(time.Minute)
	now := time.Date(2026, 11, 6, 12, 0, 0, 0, time.UTC)
	c.now = func() time.Time { return now }
	builds := 0
	build := func(context.Context) (string, error) {
		builds++
		return `{"type":"FeatureCollection","features":[]}`, nil
	}

	body, gz, err := c.get(ctx, build)
	if err != nil || builds != 1 {
		t.Fatalf("first get: builds=%d err=%v", builds, err)
	}
	zr, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(zr)
	if err != nil || !bytes.Equal(plain, body) {
		t.Fatalf("the gzip copy is %q (%v), want %q", plain, err, body)
	}

	now = now.Add(59 * time.Second)
	if _, _, err := c.get(ctx, build); err != nil || builds != 1 {
		t.Fatalf("within the minute: builds=%d err=%v", builds, err)
	}
	now = now.Add(2 * time.Second)
	if _, _, err := c.get(ctx, build); err != nil || builds != 2 {
		t.Fatalf("after the minute: builds=%d err=%v", builds, err)
	}
	c.clear()
	if _, _, err := c.get(ctx, build); err != nil || builds != 3 {
		t.Fatalf("after clear: builds=%d err=%v", builds, err)
	}

	// A failed build is not kept: the next request tries again.
	c.clear()
	down := errors.New("database down")
	if _, _, err := c.get(ctx, func(context.Context) (string, error) { return "", down }); !errors.Is(err, down) {
		t.Fatalf("failed build: %v", err)
	}
	if _, _, err := c.get(ctx, build); err != nil || builds != 4 {
		t.Fatalf("after a failed build: builds=%d err=%v", builds, err)
	}
}

func TestAcceptsGzip(t *testing.T) {
	for enc, want := range map[string]bool{
		"gzip, deflate, br":    true,
		"br;q=1.0, gzip;q=0.8": true,
		"identity":             false,
		"":                     false,
		"x-gzip":               false,
		"gzip;q=0":             false,
		"gzip; q=0.000, br":    false,
		"GZIP":                 true,
		"gzip;q=0.5":           true,
		"gzip;q=0.01":          true,
		"br, gzip;q=1":         true,
	} {
		r := httptest.NewRequest("GET", "/api/v1/towns", nil)
		r.Header.Set("Accept-Encoding", enc)
		if got := acceptsGzip(r); got != want {
			t.Errorf("%q: %v, want %v", enc, got, want)
		}
	}
}
