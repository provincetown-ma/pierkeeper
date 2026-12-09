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
		"invalid utf8":   []byte{0xFF, 0xFE, '<', 's', 'v', 'g'},
		"null byte svg":  []byte("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\">\x00</svg>"),
	} {
		if _, err := ValidateAndSanitizeLogo(bad); err == nil {
			t.Errorf("%s: expected rejection", name)
		}
	}

	// PNG header claiming 9000x9000 (> MaxLogoPixels) is rejected.
	bigPNG := makePNGBytes(1, 1)
	copy(bigPNG[16:20], []byte{0, 0, 0x23, 0x28})
	copy(bigPNG[20:24], []byte{0, 0, 0x23, 0x28})
	// Recompute IHDR CRC so png.DecodeConfig reads the dimensions and hits MaxLogoPixels.
	bigPNG[29], bigPNG[30], bigPNG[31], bigPNG[32] = 0x25, 0xc3, 0x1a, 0x5c
	if _, err := ValidateAndSanitizeLogo(bigPNG); err == nil {
		t.Fatal("over-pixel PNG should fail")
	}

	// Rotated JPEG swaps reported dimensions.
	rotJPG := jpegWithOrientation(t, solid(40, 20, color.White), 6)
	gotRot, err := ValidateAndSanitizeLogo(rotJPG)
	if err != nil {
		t.Fatalf("rotated JPEG: %v", err)
	}
	if gotRot.Width != 20 || gotRot.Height != 40 {
		t.Fatalf("rotated JPEG dims = %dx%d, want 20x40", gotRot.Width, gotRot.Height)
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

	// Unit conversions (pt, pc, in, cm, mm) and foreign namespace stripping work cleanly.
	unitSVG := `<svg xmlns="http://www.w3.org/2000/svg" xmlns:foo="urn:foo" width="72pt" height="2.54cm"><foo:layer><foo:item/></foo:layer><text>Harbor</text></svg>`
	gotUnit, err := ValidateAndSanitizeLogo([]byte(unitSVG))
	if err != nil {
		t.Fatalf("unit SVG failed: %v", err)
	}
	if gotUnit.Width != 96 || gotUnit.Height != 96 {
		t.Fatalf("unit SVG dims = %dx%d, want 96x96", gotUnit.Width, gotUnit.Height)
	}
	for _, extra := range []string{
		`<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="25.4mm"><rect width="10" height="10"/></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg" width="6pc" height="96px"><rect width="10" height="10"/></svg>`,
	} {
		g, err := ValidateAndSanitizeLogo([]byte(extra))
		if err != nil {
			t.Fatalf("extra unit SVG failed: %v", err)
		}
		if g.Width != 96 || g.Height != 96 {
			t.Fatalf("extra unit SVG dims = %dx%d, want 96x96", g.Width, g.Height)
		}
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
		"style comment split @import": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<style>@im<!-- x -->port "https://evil.example/a.css";</style>
			</svg>`,
		"style comment split url()": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<style>rect{fill:u<!-- -->rl(https://evil.example/a.png)}</style>
			</svg>`,
		"style cdata split url()": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<style>rect{fill:ur<![CDATA[l]]>(https://evil.example/a.png)}</style>
			</svg>`,
		"style child element": `
			<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
				<style><g/>rect{fill:red}</style>
			</svg>`,
		"malformed xml": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect></svg>`,
		"non-svg root": `<g xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`,
		"wrong svg namespace": `<svg xmlns="https://evil.example/svg" width="10" height="10"/>`,
		"multiple root svgs": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`,
		"text outside svg": `hello <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`,
		"deep nesting": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">` + strings.Repeat("<g>", 70) + strings.Repeat("</g>", 70) + `</svg>`,
		"too many elements": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">` + strings.Repeat("<rect/>", 20005) + `</svg>`,
		"src attribute": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect src="https://evil.example"/></svg>`,
		"external href": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect href="https://evil.example"/></svg>`,
		"bad href namespace": `<svg xmlns="http://www.w3.org/2000/svg" xmlns:bad="urn:bad" width="10" height="10"><use bad:href="#a"/></svg>`,
		"http in attr": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect class="https://evil.example"/></svg>`,
		"percent width without viewBox": `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="10"/>`,
		"percent height without viewBox": `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="100%"/>`,
		"bad viewBox count": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10"/>`,
		"bad viewBox number": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 x 10"/>`,
		"bad viewBox zero": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 10"/>`,
		"bad length format": `<svg xmlns="http://www.w3.org/2000/svg" width="abc" height="10"/>`,
		"over-max length unit": `<svg xmlns="http://www.w3.org/2000/svg" width="500in" height="10"/>`,
	}

	for name, payload := range payloads {
		if _, err := ValidateAndSanitizeLogo([]byte(payload)); err == nil {
			t.Errorf("%s: expected SVG payload to be rejected", name)
		}
	}
}

func TestValidateAndSanitizeLogoExtraEdgeCases(t *testing.T) {
	// 1. LogoValidationError.Error() string
	if _, err := ValidateAndSanitizeLogo([]byte("not an image")); err == nil || err.Error() == "" {
		t.Fatalf("expected non-empty error string, got %v", err)
	}

	// 2. Truncated PNG & JPEG (DecodeConfig passes, Decode fails) and corrupt WebP.
	goodPNG := makePNGBytes(20, 20)
	if _, err := ValidateAndSanitizeLogo(goodPNG[:len(goodPNG)-10]); err == nil {
		t.Fatal("expected truncated PNG failure")
	}
	goodJPEG := makeJPEGBytes(20, 20)
	if _, err := ValidateAndSanitizeLogo(goodJPEG[:len(goodJPEG)-8]); err == nil {
		t.Fatal("expected truncated JPEG failure")
	}
	badWebP := []byte("RIFF\x10\x00\x00\x00WEBPVP8 \x04\x00\x00\x00\x00\x00\x00\x00")
	if _, err := ValidateAndSanitizeLogo(badWebP); err == nil {
		t.Fatal("expected corrupt WebP failure")
	}

	// 3. Oversized PNG & JPEG dimensions (patch IHDR / SOF0 height to exceed MaxLogoPixels).
	hugePNG := make([]byte, len(goodPNG))
	copy(hugePNG, goodPNG)
	// PNG IHDR starts at byte 16: width (4 bytes), height (4 bytes); set width=30000, height=1000.
	hugePNG[16], hugePNG[17], hugePNG[18], hugePNG[19] = 0, 0, 0x75, 0x30
	hugePNG[20], hugePNG[21], hugePNG[22], hugePNG[23] = 0, 0, 0x03, 0xe8
	if _, err := ValidateAndSanitizeLogo(hugePNG); err == nil {
		t.Fatal("expected oversized PNG pixel bounds failure")
	}
	hugeJPEG := append([]byte(nil), goodJPEG...)
	if idx := bytes.Index(hugeJPEG, []byte{0xFF, 0xC0}); idx >= 0 && idx+9 < len(hugeJPEG) {
		hugeJPEG[idx+5], hugeJPEG[idx+6] = 0x75, 0x30 // height=30000
		hugeJPEG[idx+7], hugeJPEG[idx+8] = 0x03, 0xe8 // width=1000
		if _, err := ValidateAndSanitizeLogo(hugeJPEG); err == nil {
			t.Fatal("expected oversized JPEG pixel bounds failure")
		}
	}

	// 4. Root SVG preserving safe class attribute and safe CSS comment, plus bad height & unclosed CSS comment.
	safeCSS := `<svg xmlns="http://www.w3.org/2000/svg" class="seal" width="10" height="10"><style>/* comment */ rect{fill:red}</style><rect width="10" height="10"/></svg>`
	out, err := ValidateAndSanitizeLogo([]byte(safeCSS))
	if err != nil || !strings.Contains(string(out.Data), `class="seal"`) {
		t.Fatalf("safe SVG with class + CSS comment failed: err=%v out=%s", err, string(out.Data))
	}
	if _, err := ValidateAndSanitizeLogo([]byte(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="bad"><rect/></svg>`)); err == nil {
		t.Fatal("expected bad SVG height error")
	}
	if _, err := ValidateAndSanitizeLogo([]byte(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect style="fill:red /* unclosed"/></svg>`)); err != nil {
		t.Fatalf("safe style with unclosed CSS comment unexpectedly failed: %v", err)
	}
}
