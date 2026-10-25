// Package storage abstracts durable staging for large async uploads (the sonar mosaic). The
// upload handler streams the file to a Store and returns immediately; the background ingest
// worker reads it back. Two implementations: a local filesystem store (dev/tests, or a
// single-instance deployment with a volume) and an S3-compatible store (the Railway bucket).
package storage

import (
	"context"
	"io"
	"log"

	"github.com/arelenglish/harbor_master/backend/internal/config"
)

type Store interface {
	// Put streams r (size bytes; -1 if unknown) to the object named key.
	Put(ctx context.Context, key string, r io.Reader, size int64) error
	// Get opens the object for reading. The caller must Close it.
	Get(ctx context.Context, key string) (io.ReadCloser, error)
	// Delete removes the object (no error if absent).
	Delete(ctx context.Context, key string) error
}

// New picks the S3-compatible store when a bucket is configured, else the filesystem store.
// With cfg.StorageDeleteDisabled, Delete on the returned Store does nothing (see NoDelete).
func New(cfg config.Config) (Store, error) {
	var s Store
	var err error
	if cfg.S3Bucket != "" {
		s, err = newS3Store(cfg)
	} else {
		s, err = newFSStore(cfg.StagingDir)
	}
	if err != nil {
		return nil, err
	}
	if cfg.StorageDeleteDisabled {
		return NoDelete(s), nil
	}
	return s, nil
}

// NoDelete wraps a Store so that Delete is a no-op that logs the key. Put and Get go
// through. A PR review environment uses it, because it shares staging's bucket.
func NoDelete(s Store) Store { return noDeleteStore{s} }

type noDeleteStore struct{ Store }

func (noDeleteStore) Delete(_ context.Context, key string) error {
	log.Printf("storage: delete of %q skipped (deletes are off in this environment)", key)
	return nil
}
