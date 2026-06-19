package storage

import (
	"context"
	"io"
	"net/url"
	"strings"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"github.com/arelenglish/harbor_master/backend/internal/config"
)

// s3Store stages objects in an S3-compatible bucket (the Railway object-storage bucket) via
// minio-go. Streaming Put/Get keeps memory flat for large (~hundreds of MB) uploads.
type s3Store struct {
	client *minio.Client
	bucket string
}

func newS3Store(cfg config.Config) (Store, error) {
	// minio-go wants the endpoint as a bare host (no scheme); Railway's ENDPOINT is a full URL
	// (e.g. https://storage.railway.app). Parse it: strip the scheme into Host and derive Secure
	// from it (https → TLS). A bare host (no scheme) is used as-is with the configured S3UseSSL.
	endpoint := cfg.S3Endpoint
	secure := cfg.S3UseSSL
	if u, err := url.Parse(cfg.S3Endpoint); err == nil && u.Host != "" {
		endpoint = u.Host
		secure = u.Scheme != "http"
	} else {
		endpoint = strings.TrimPrefix(strings.TrimPrefix(endpoint, "https://"), "http://")
	}

	client, err := minio.New(endpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(cfg.S3AccessKey, cfg.S3SecretKey, ""),
		Secure: secure,
		Region: cfg.S3Region,
		// Railway Buckets use virtual-hosted–style URLs (bucket as subdomain); minio's "auto"
		// lookup would pick path-style for a non-AWS endpoint, so force DNS (virtual-hosted).
		BucketLookup: minio.BucketLookupDNS,
	})
	if err != nil {
		return nil, err
	}
	return &s3Store{client: client, bucket: cfg.S3Bucket}, nil
}

func (s *s3Store) Put(ctx context.Context, key string, r io.Reader, size int64) error {
	_, err := s.client.PutObject(ctx, s.bucket, key, r, size, minio.PutObjectOptions{
		ContentType: "application/octet-stream",
	})
	return err
}

func (s *s3Store) Get(ctx context.Context, key string) (io.ReadCloser, error) {
	obj, err := s.client.GetObject(ctx, s.bucket, key, minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	return obj, nil
}

func (s *s3Store) Delete(ctx context.Context, key string) error {
	return s.client.RemoveObject(ctx, s.bucket, key, minio.RemoveObjectOptions{})
}
