// Package email renders branded, email-client-safe HTML (plus a plaintext
// alternative) for all transactional mail. It has no dependencies on the auth or
// applications packages, so both can render through it without an import cycle.
//
// The HTML is deliberately old-school: a 600px table layout with fully inlined
// styles and a "bulletproof" button. That is the only thing that renders reliably
// across Gmail, Outlook, and Apple Mail — <style> blocks, flexbox, and grid do not.
package email

import (
	"bytes"
	"html/template"
	"strconv"
	"strings"
)

// Brand carries the per-message identity. Tenant mail uses the municipality's name and
// color; platform mail uses DefaultBrand.
type Brand struct {
	Name  string
	Color string // hex, e.g. "#0284c7"
}

// DefaultBrand is the platform (PierKeeper) identity, used when no tenant applies.
var DefaultBrand = Brand{Name: "PierKeeper", Color: "#0284c7"}

// Button is an optional call-to-action. Color overrides the button fill (defaults to Brand.Color).
type Button struct {
	Text  string
	URL   string
	Color string
}

// Message is the content model for one email.
type Message struct {
	Brand     Brand
	Preheader string   // hidden inbox-preview text
	Heading   string   // <h1>
	Body      []string // paragraphs
	Button    *Button  // optional CTA
	Images    []Image  // inline photos, shown after the body (CID attachments of the email)
	// Unsubscribe is the address of the unsubscribe page. When set, the footer links to it.
	Unsubscribe string
}

// Image is one inline photo. The email carries the bytes as an attachment with ContentID;
// the HTML refers to it as src="cid:<ContentID>". Width is the display width in pixels
// (0 = 536, the content width).
type Image struct {
	ContentID string
	Alt       string
	Width     int
}

// Render returns (htmlBody, textBody). The text body always includes the button URL so
// links remain usable (and extractable) in plaintext-only clients.
func Render(m Message) (string, string) {
	if m.Brand.Name == "" {
		m.Brand.Name = DefaultBrand.Name
	}
	if m.Brand.Color == "" {
		m.Brand.Color = DefaultBrand.Color
	}
	for i := range m.Images {
		if m.Images[i].Width <= 0 || m.Images[i].Width > 536 {
			m.Images[i].Width = 536
		}
	}

	var html bytes.Buffer
	if err := tmpl.Execute(&html, m); err != nil {
		// Template is static + validated at init; fall back to text on the off chance.
		return "", text(m)
	}
	return html.String(), text(m)
}

func text(m Message) string {
	var b strings.Builder
	b.WriteString(m.Brand.Name + "\n\n")
	if m.Heading != "" {
		b.WriteString(m.Heading + "\n\n")
	}
	for _, p := range m.Body {
		b.WriteString(p + "\n\n")
	}
	switch n := len(m.Images); {
	case n == 1:
		b.WriteString("(1 photo attached)\n\n")
	case n > 1:
		b.WriteString("(" + strconv.Itoa(n) + " photos attached)\n\n")
	}
	if m.Button != nil {
		b.WriteString(m.Button.Text + ": " + m.Button.URL + "\n")
	}
	if m.Unsubscribe != "" {
		b.WriteString("\nUnsubscribe: " + m.Unsubscribe + "\n")
	}
	return b.String()
}

var tmpl = template.Must(template.New("email").Parse(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
</head>
<body style="margin:0;padding:0;background:#f1f5f9;-webkit-font-smoothing:antialiased;">
<span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;overflow:hidden;">{{.Preheader}}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5f9;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;box-shadow:0 1px 3px rgba(15,23,42,0.08);">
<tr><td style="background:{{.Brand.Color}};padding:22px 32px;">
<span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:-0.01em;">&#9875; {{.Brand.Name}}</span>
</td></tr>
<tr><td style="padding:32px;">
{{if .Heading}}<h1 style="margin:0 0 16px;font-size:21px;line-height:1.3;color:#0f172a;font-weight:700;">{{.Heading}}</h1>{{end}}
{{range .Body}}<p style="margin:0 0 16px;color:#334155;font-size:15px;line-height:1.6;">{{.}}</p>{{end}}
{{range .Images}}<p style="margin:0 0 16px;"><img src="cid:{{.ContentID}}" alt="{{.Alt}}" width="{{.Width}}" style="display:block;max-width:100%;height:auto;border-radius:8px;border:0;"></p>{{end}}
{{if .Button}}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
<tr><td style="border-radius:8px;background:{{or .Button.Color .Brand.Color}};">
<a href="{{.Button.URL}}" style="display:inline-block;padding:13px 26px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">{{.Button.Text}}</a>
</td></tr>
</table>
<p style="margin:0;color:#94a3b8;font-size:13px;line-height:1.5;">Or paste this link into your browser:<br>
<a href="{{.Button.URL}}" style="color:{{or .Button.Color .Brand.Color}};word-break:break-all;">{{.Button.URL}}</a></p>
{{end}}
</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid #e2e8f0;">
<p style="margin:0;color:#94a3b8;font-size:12px;line-height:1.5;">{{.Brand.Name}} &middot; municipal harbor management{{if .Unsubscribe}} &middot; <a href="{{.Unsubscribe}}" style="color:#64748b;">Unsubscribe</a>{{end}}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`))
