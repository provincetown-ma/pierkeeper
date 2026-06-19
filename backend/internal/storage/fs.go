package storage

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// fsStore stages objects as files under a base directory. Keys are flattened (slashes → "__")
// so every object is a single file in base — no nested dirs to manage. Suitable for dev/tests
// and a single-instance deployment with a mounted volume.
type fsStore struct{ base string }

func newFSStore(base string) (Store, error) {
	if err := os.MkdirAll(base, 0o755); err != nil {
		return nil, err
	}
	return &fsStore{base: base}, nil
}

func (s *fsStore) path(key string) string {
	return filepath.Join(s.base, strings.ReplaceAll(key, "/", "__"))
}

func (s *fsStore) Put(_ context.Context, key string, r io.Reader, _ int64) error {
	f, err := os.Create(s.path(key))
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = io.Copy(f, r)
	return err
}

func (s *fsStore) Get(_ context.Context, key string) (io.ReadCloser, error) {
	return os.Open(s.path(key))
}

func (s *fsStore) Delete(_ context.Context, key string) error {
	err := os.Remove(s.path(key))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
