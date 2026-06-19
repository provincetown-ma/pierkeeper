// Package storage abstracts durable staging for large async uploads (the sonar mosaic). The
// upload handler streams the file to a Store and returns immediately; the background ingest
// worker reads it back. Two implementations: a local filesystem store (dev/tests, or a
// single-instance deployment with a volume) and an S3-compatible store (the Railway bucket).
package storage

import (
	"context"
	"io"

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
func New(cfg config.Config) (Store, error) {
	if cfg.S3Bucket != "" {
		return newS3Store(cfg)
	}
	return newFSStore(cfg.StagingDir)
}
