package csv

import (
	"fmt"
	"strings"
)

// Column defines one visible UI column that may be exported for row type T.
type Column[T any] struct {
	Key    string
	Header string
	Value  func(T) string
}

// ColumnSet holds the ordered allowlist of visible UI columns for an exportable record type.
type ColumnSet[T any] struct {
	cols  []Column[T]
	byKey map[string]Column[T]
}

// NewColumnSet validates and indexes the allowed export columns.
func NewColumnSet[T any](cols ...Column[T]) (*ColumnSet[T], error) {
	if len(cols) == 0 {
		return nil, fmt.Errorf("csv: column set requires at least one column")
	}
	byKey := make(map[string]Column[T], len(cols))
	out := make([]Column[T], 0, len(cols))
	for _, c := range cols {
		key := strings.TrimSpace(c.Key)
		header := strings.TrimSpace(c.Header)
		if key == "" {
			return nil, fmt.Errorf("csv: column key must not be empty")
		}
		if header == "" {
			return nil, fmt.Errorf("csv: column %q header must not be empty", key)
		}
		if c.Value == nil {
			return nil, fmt.Errorf("csv: column %q value function must not be nil", key)
		}
		if _, exists := byKey[key]; exists {
			return nil, fmt.Errorf("csv: duplicate column key %q", key)
		}
		col := Column[T]{Key: key, Header: header, Value: c.Value}
		byKey[key] = col
		out = append(out, col)
	}
	return &ColumnSet[T]{cols: out, byKey: byKey}, nil
}

// MustColumnSet builds a ColumnSet and panics if the column definitions are invalid.
func MustColumnSet[T any](cols ...Column[T]) *ColumnSet[T] {
	cs, err := NewColumnSet(cols...)
	if err != nil {
		panic(err)
	}
	return cs
}

// Keys returns the allowed column keys in their default display order.
func (cs *ColumnSet[T]) Keys() []string {
	out := make([]string, len(cs.cols))
	for i, c := range cs.cols {
		out[i] = c.Key
	}
	return out
}

// DefaultColumns returns all visible UI columns in their canonical display order.
func (cs *ColumnSet[T]) DefaultColumns() []Column[T] {
	out := make([]Column[T], len(cs.cols))
	copy(out, cs.cols)
	return out
}

// Resolve validates requested column keys against the allowlist and returns them in the
// caller-specified order. An empty slice returns all default visible columns.
func (cs *ColumnSet[T]) Resolve(requested []string) ([]Column[T], error) {
	if len(requested) == 0 {
		return cs.DefaultColumns(), nil
	}
	seen := make(map[string]struct{}, len(requested))
	resolved := make([]Column[T], 0, len(requested))
	for _, rawKey := range requested {
		key := strings.TrimSpace(rawKey)
		if key == "" {
			return nil, &ValidationError{
				Message: "Choose valid columns to export.",
				Field:   "columns",
			}
		}
		col, ok := cs.byKey[key]
		if !ok {
			return nil, &ValidationError{
				Message: unknownColumnMessage(key),
				Field:   "columns",
			}
		}
		if _, dup := seen[key]; dup {
			return nil, &ValidationError{
				Message: "Each column may only be selected once.",
				Field:   "columns",
			}
		}
		seen[key] = struct{}{}
		resolved = append(resolved, col)
	}
	return resolved, nil
}

func unknownColumnMessage(key string) string {
	for i := 0; i < len(key); i++ {
		b := key[i]
		if b < 0x20 || b > 0x7e {
			return "Choose only visible table columns to export."
		}
	}
	if len(key) > 40 {
		return "Choose only visible table columns to export."
	}
	return fmt.Sprintf("Column %q is not a visible export column.", key)
}
