package images

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"
)

func makePNGBytes(w, h int) []byte {
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	im.Set(0, 0, color.RGBA{R: 14, G: 165, B: 233, A: 255})
	var buf bytes.Buffer
	_ = png.Encode(&buf, im)
	return buf.Bytes()
}

func makeJPEGBytes(w, h int) []byte {
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	im.Set(0, 0, color.RGBA{R: 14, G: 165, B: 233, A: 255})
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, im, &jpeg.Options{Quality: 85})
	return buf.Bytes()
}

// makeMinimalLosslessWebP builds a valid 1x1 VP8L WebP image.
func makeMinimalLosslessWebP() []byte {
	return []byte{
		82, 73, 70, 70, 30, 0, 0, 0, 87, 69, 66, 80,
		86, 80, 56, 76, 17, 0, 0, 0, 47, 0, 0, 0, 0, 7, 208,
		255, 254, 247, 191, 255, 129, 136, 232, 127, 0, 0,
	}
}

func TestValidateAndSanitizeLogo_RasterAndLimits(t *testing.T) {
	pngData := makePNGBytes(120, 60)
	got, err := ValidateAndSanitizeLogo(pngData)
	if err != nil {
		t.Fatalf("valid PNG: %v", err)
	}
	if got.ContentType != "image/png" || got.Ext != ".png" || got.Width != 120 || got.Height != 60 || len(got.SHA256) != 64 {
		t.Fatalf("unexpected PNG metadata: %+v", got)
	}

	jpgData := makeJPEGBytes(80, 40)
	got, err = ValidateAndSanitizeLogo(jpgData)
	if err != nil {
		t.Fatalf("valid JPEG: %v", err)
	}
	if got.ContentType != "image/jpeg" || got.Ext != ".jpg" || got.Width != 80 || got.Height != 40 {
		t.Fatalf("unexpected JPEG metadata: %+v", got)
	}

	webpData := makeMinimalLosslessWebP()
	got, err = ValidateAndSanitizeLogo(webpData)
	if err != nil {
		t.Fatalf("valid WebP: %v", err)
	}
	if got.ContentType != "image/webp" || got.Ext != ".webp" || got.Width != 1 || got.Height != 1 {
		t.Fatalf("unexpected WebP metadata: %+v", got)
	}

	if _, err := ValidateAndSanitizeLogo(nil); err == nil {
		t.Fatal("empty file should fail")
	}
	oversized := make([]byte, MaxLogoBytes+1)
	if _, err := ValidateAndSanitizeLogo(oversized); err == nil {
		t.Fatal("oversized file should fail")
	}

	for name, bad := range map[string][]byte{
		"html":           []byte("<html><body><script>alert(1)</script></body></html>"),
		"pdf":            []byte("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"),
		"elf executable": []byte("\x7fELF\x02\x01\x01\x00"),
		"corrupt png":    append([]byte("\x89PNG\r\n\x1a\n"), []byte("not-a-real-png")...),
		"corrupt jpeg":   []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x02},
		"corrupt webp":   []byte("RIFF\x10\x00\x00\x00WEBPVP8 \x04\x00\x00\x00abcd"),
		"gif":            []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;"),
	} {
		if _, err := ValidateAndSanitizeLogo(bad); err == nil {
			t.Errorf("%s: expected rejection", name)
		}
	}
}

func TestValidateAndSanitizeLogo_ValidSVGAndStripping(t *testing.T) {
	svg := `<?xml version="1.0" encoding="UTF-8"?>
<!-- comment to strip -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 120 80" width="100%" height="100%">
  <metadata>editor metadata</metadata>
  <defs>
    <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0ea5e9"/>
      <stop offset="100%" stop-color="#0369a1"/>
    </linearGradient>
    <path id="wave" d="M0 40 Q30 10 60 40 T120 40"/>
  </defs>
  <style>.badge { fill: #0ea5e9; }</style>
  <rect x="0" y="0" width="120" height="80" fill="url(#g1)" inkscape:label="bg"/>
  <use xlink:href="#wave" stroke="#ffffff" fill="none"/>
  <title>Town Seal</title>
</svg>`

	got, err := ValidateAndSanitizeLogo([]byte(svg))
	if err != nil {
		t.Fatalf("valid SVG failed: %v", err)
	}
	if got.ContentType != "image/svg+xml" || got.Ext != ".svg" || got.Width != 120 || got.Height != 80 {
		t.Fatalf("unexpected SVG metadata: %+v", got)
	}
	out := string(got.Data)
	if !strings.HasPrefix(out, `<svg xmlns="http://www.w3.org/2000/svg"`) {
		t.Fatalf("missing SVG namespace on root: %s", out)
	}
	if !strings.Contains(out, `width="120"`) || !strings.Contains(out, `height="80"`) || !strings.Contains(out, `viewBox="0 0 120 80"`) {
		t.Fatalf("expected finite normalized dimensions in SVG: %s", out)
	}
	if strings.Contains(out, "comment to strip") || strings.Contains(out, "metadata") || strings.Contains(out, "inkscape") {
		t.Fatalf("expected comments/metadata/editor attrs stripped: %s", out)
	}
	if !strings.Contains(out, `fill="url(#g1)"`) || !strings.Contains(out, `xlink:href="#wave"`) {
		t.Fatalf("expected internal #id references preserved: %s", out)
	}
}

func TestValidateAndSanitizeLogo_RejectsSVGPayloads(t *testing.T) {
	payloads := map[string]string{
		"script tag": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<script>alert(1)</script>
				<circle cx="50" cy="50" r="20"/>
			</svg>`,
		"onload attribute": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" onload="alert(1)">
				<circle cx="50" cy="50" r="20"/>
			</svg>`,
		"onclick on child": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<rect width="50" height="50" onclick="alert(1)"/>
			</svg>`,
		"foreignObject": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></body></foreignObject>
			</svg>`,
		"iframe": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<iframe src="https://evil.example"/>
			</svg>`,
		"animate": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<animate attributeName="href" to="javascript:alert(1)"/>
			</svg>`,
		"set": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<set attributeName="onbegin" to="alert(1)"/>
			</svg>`,
		"javascript href": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<a href="javascript:alert(1)"><rect width="10" height="10"/></a>
			</svg>`,
		"encoded javascript href on use": `
			<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100">
				<use xlink:href="&#x6a;avascript:alert(1)"/>
			</svg>`,
		"external use xlink:href": `
			<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100">
				<use xlink:href="https://evil.example/sprite.svg#icon"/>
			</svg>`,
		"style tag @import": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<style>@import url("https://evil.example/a.css");</style>
			</svg>`,
		"style tag url()": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<style>rect { fill: url(https://evil.example/track.png); }</style>
			</svg>`,
		"inline style url()": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<rect width="10" height="10" style="fill: url(https://evil.example/x.png)"/>
			</svg>`,
		"inline style expression": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<rect width="10" height="10" style="width: expression(alert(1))"/>
			</svg>`,
		"inline style moz-binding": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<rect width="10" height="10" style="-moz-binding: url(#x)"/>
			</svg>`,
		"css escape in style": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<rect width="10" height="10" style="fill: \75rl(https://evil.example)"/>
			</svg>`,
		"external fill url": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<rect width="10" height="10" fill="url(https://evil.example/g.svg#a)"/>
			</svg>`,
		"xxe entity": `<?xml version="1.0"?>
			<!DOCTYPE svg [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><text>&xxe;</text></svg>`,
		"doctype": `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>`,
		"trailing html polyglot": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="10"/></svg><script>alert(1)</script>`,
		"missing dimensions": `
			<svg xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="10"/></svg>`,
		"infinite dimension": `
			<svg xmlns="http://www.w3.org/2000/svg" width="999999" height="100"><circle cx="50" cy="50" r="10"/></svg>`,
		"zero dimension": `
			<svg xmlns="http://www.w3.org/2000/svg" width="0" height="100"><circle cx="50" cy="50" r="10"/></svg>`,
		"image tag": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><image href="https://evil.example/a.png" width="10" height="10"/></svg>`,
		"xml-stylesheet pi": `<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?>
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>`,
	}

	for name, payload := range payloads {
		if _, err := ValidateAndSanitizeLogo([]byte(payload)); err == nil {
			t.Errorf("%s: expected SVG payload to be rejected", name)
		}
	}
}
