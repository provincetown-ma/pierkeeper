package insurance

import (
	"bytes"
	"context"
	"fmt"

	"github.com/pdfcpu/pdfcpu/pkg/api"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/model"
)

// MaxPages is the most pages the model reads. A certificate states its facts on the first
// page; the full policy wording behind it is not worth the tokens.
const MaxPages = 4

// pdfConf is pdfcpu's relaxed configuration: a certificate from a carrier's print system is
// often not a strict PDF, and we only count and copy pages.
// It is stateless on purpose. The default configuration makes a folder in the user
// configuration directory on first use, and it panics when it cannot. The server must never
// write to disk here.
func pdfConf() *model.Configuration {
	c := model.NewStatelessConfiguration()
	c.ValidationMode = model.ValidationRelaxed
	return c
}

// PrepareForModel returns the bytes the model reads. An image passes through. A PDF is
// counted and, over MaxPages, trimmed to pages 1..MaxPages (trimmed = true). A PDF pdfcpu
// cannot open (broken, encrypted) is ErrUnreadable.
func PrepareForModel(ctx context.Context, data []byte, contentType string) (out []byte, trimmed bool, err error) {
	if contentType != "application/pdf" {
		return data, false, nil
	}
	n, err := api.PageCount(ctx, bytes.NewReader(data), pdfConf())
	if err != nil {
		return nil, false, fmt.Errorf("%w: page count: %v", ErrUnreadable, err)
	}
	if n <= MaxPages {
		return data, false, nil
	}
	var buf bytes.Buffer
	if err := api.Trim(ctx, bytes.NewReader(data), &buf, []string{fmt.Sprintf("1-%d", MaxPages)}, pdfConf()); err != nil {
		return nil, false, fmt.Errorf("%w: trim: %v", ErrUnreadable, err)
	}
	return buf.Bytes(), true, nil
}
