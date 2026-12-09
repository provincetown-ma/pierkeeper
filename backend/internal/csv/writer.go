// Package csv provides the shared authorized CSV export writer, column allowlist
// validation, and tenant-scoped HTTP streaming helper.
package csv

import (
	"bufio"
	"io"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"
)

// BOM is the UTF-8 byte order mark prepended so spreadsheet applications open UTF-8
// municipal exports with the expected character encoding.
var BOM = []byte{0xEF, 0xBB, 0xBF}

const (
	writeBufferBytes = 32 * 1024
	defaultFlushRows = 256
)

func isRawFormulaStart(b byte) bool {
	switch b {
	case '=', '+', '-', '@', '\t', '\r':
		return true
	default:
		return false
	}
}

func isFormulaOperator(r rune) bool {
	switch r {
	case '=', '+', '-', '@':
		return true
	default:
		return false
	}
}

func isLeadingBlank(r rune) bool {
	return unicode.IsSpace(r) || r == '\u2028' || r == '\u2029' || r == '\ufeff'
}

// SanitizeFormula prefixes a single quote when a cell begins with a spreadsheet formula
// trigger (=, +, -, @, \t, \r) or begins with one of (=, +, -, @) after leading whitespace.
func SanitizeFormula(s string) string {
	if s == "" {
		return ""
	}
	if isRawFormulaStart(s[0]) {
		return "'" + s
	}
	trimmed := strings.TrimLeftFunc(s, isLeadingBlank)
	if trimmed != "" {
		r, _ := utf8.DecodeRuneInString(trimmed)
		if isFormulaOperator(r) {
			return "'" + s
		}
	}
	return s
}

// FormatCell neutralizes spreadsheet formulas and applies RFC 4180 quoting for commas,
// double quotes, and line breaks.
func FormatCell(s string) string {
	s = SanitizeFormula(s)
	if strings.ContainsAny(s, ",\"\r\n") {
		return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
	}
	return s
}

// Writer streams RFC 4180 CSV rows with a leading UTF-8 BOM and bounded memory usage.
type Writer struct {
	buf        *bufio.Writer
	flusher    http.Flusher
	bomWritten bool
	rows       int64
	flushEvery int64
}

// NewWriter creates a streaming CSV writer targeting w.
func NewWriter(w io.Writer) *Writer {
	flusher, _ := w.(http.Flusher)
	return &Writer{
		buf:        bufio.NewWriterSize(w, writeBufferBytes),
		flusher:    flusher,
		flushEvery: defaultFlushRows,
	}
}

func (w *Writer) ensureBOM() error {
	if w.bomWritten {
		return nil
	}
	if _, err := w.buf.Write(BOM); err != nil {
		return err
	}
	w.bomWritten = true
	return nil
}

func (w *Writer) writeRecord(cells []string) error {
	if err := w.ensureBOM(); err != nil {
		return err
	}
	for i, c := range cells {
		if i > 0 {
			if err := w.buf.WriteByte(','); err != nil {
				return err
			}
		}
		if _, err := w.buf.WriteString(FormatCell(c)); err != nil {
			return err
		}
	}
	if _, err := w.buf.WriteString("\r\n"); err != nil {
		return err
	}
	return nil
}

// WriteHeader writes the UTF-8 BOM (if not already written) and the header record.
func (w *Writer) WriteHeader(headers []string) error {
	return w.writeRecord(headers)
}

// WriteRow writes one data record, flushing periodically so large exports stream steadily.
func (w *Writer) WriteRow(cells []string) error {
	if err := w.writeRecord(cells); err != nil {
		return err
	}
	w.rows++
	if w.flushEvery > 0 && w.rows%w.flushEvery == 0 {
		return w.Flush()
	}
	return nil
}

// RowsWritten returns the number of data records written so far.
func (w *Writer) RowsWritten() int64 {
	return w.rows
}

// Flush writes buffered CSV bytes to the underlying writer and flushes HTTP responses.
func (w *Writer) Flush() error {
	if err := w.buf.Flush(); err != nil {
		return err
	}
	if w.flusher != nil {
		w.flusher.Flush()
	}
	return nil
}
