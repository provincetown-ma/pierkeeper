package insurance

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/pdfcpu/pdfcpu/pkg/api"
)

// minimalPDF writes an uncompressed PDF with n blank pages and a correct xref table.
func minimalPDF(n int) []byte {
	var b bytes.Buffer
	var offsets []int
	w := func(s string) { b.WriteString(s) }
	obj := func(s string) { offsets = append(offsets, b.Len()); w(s) }
	w("%PDF-1.4\n")
	obj("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n")
	kids := ""
	for i := 0; i < n; i++ {
		kids += fmt.Sprintf("%d 0 R ", 3+i)
	}
	obj(fmt.Sprintf("2 0 obj << /Type /Pages /Kids [ %s] /Count %d >> endobj\n", kids, n))
	for i := 0; i < n; i++ {
		obj(fmt.Sprintf("%d 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n", 3+i))
	}
	xref := b.Len()
	w(fmt.Sprintf("xref\n0 %d\n0000000000 65535 f \n", len(offsets)+1))
	for _, o := range offsets {
		w(fmt.Sprintf("%010d 00000 n \n", o))
	}
	w(fmt.Sprintf("trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(offsets)+1, xref))
	return b.Bytes()
}

func TestPrepareForModelTrimsLongPDFs(t *testing.T) {
	ctx := context.Background()
	short := minimalPDF(2)
	out, trimmed, err := PrepareForModel(ctx, short, "application/pdf")
	if err != nil || trimmed || !bytes.Equal(out, short) {
		t.Fatalf("a 2-page PDF is sent as is: trimmed=%v err=%v", trimmed, err)
	}
	long := minimalPDF(10)
	out, trimmed, err = PrepareForModel(ctx, long, "application/pdf")
	if err != nil || !trimmed {
		t.Fatalf("a 10-page PDF is trimmed: trimmed=%v err=%v", trimmed, err)
	}
	n, err := api.PageCount(ctx, bytes.NewReader(out), pdfConf())
	if err != nil || n != MaxPages {
		t.Fatalf("trimmed copy has %d pages (%v), want %d", n, err, MaxPages)
	}
}

func TestPrepareForModelImagesPassThrough(t *testing.T) {
	img := []byte{0xff, 0xd8, 0xff, 0xe0, 1, 2, 3}
	out, trimmed, err := PrepareForModel(context.Background(), img, "image/jpeg")
	if err != nil || trimmed || !bytes.Equal(out, img) {
		t.Fatalf("an image is sent as is: %v %v", trimmed, err)
	}
}

func TestPrepareForModelRefusesABrokenPDF(t *testing.T) {
	_, _, err := PrepareForModel(context.Background(), []byte("%PDF-1.4 not really a pdf"), "application/pdf")
	if !errors.Is(err, ErrUnreadable) {
		t.Fatalf("want ErrUnreadable, got %v", err)
	}
}
