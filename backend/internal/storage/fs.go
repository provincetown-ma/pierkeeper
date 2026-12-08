package storage

import (
	"context"
	"fmt"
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
	if err := os.MkdirAll(base, 0o750); err != nil {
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

func (s *fsStore) Stat(_ context.Context, key string) (ObjectInfo, error) {
	fi, err := os.Stat(s.path(key))
	if err != nil {
		return ObjectInfo{}, err
	}
	return ObjectInfo{
		Size:    fi.Size(),
		ETag:    fmt.Sprintf(`"%x-%x"`, fi.Size(), fi.ModTime().UnixNano()),
		ModTime: fi.ModTime(),
	}, nil
}

type rangeReadCloser struct {
	r io.Reader
	c io.Closer
}

func (rc *rangeReadCloser) Read(p []byte) (int, error) { return rc.r.Read(p) }
func (rc *rangeReadCloser) Close() error               { return rc.c.Close() }

func (s *fsStore) GetRange(_ context.Context, key string, start, end int64) (io.ReadCloser, error) {
	if start < 0 || end < start {
		return nil, fmt.Errorf("storage: invalid byte range %d-%d", start, end)
	}
	length := end - start + 1
	if length <= 0 {
		return nil, fmt.Errorf("storage: invalid byte range %d-%d", start, end)
	}
	f, err := os.Open(s.path(key))
	if err != nil {
		return nil, err
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		_ = f.Close()
		return nil, err
	}
	return &rangeReadCloser{
		r: io.LimitReader(f, length),
		c: f,
	}, nil
}
