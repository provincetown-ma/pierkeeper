package images

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"testing"
)

func solid(w, h int, c color.Color) *image.RGBA {
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			im.Set(x, y, c)
		}
	}
	return im
}

// jpegWithOrientation encodes im as a JPEG and inserts an APP1 Exif segment with the
// orientation tag, so the parser is tested on a real JPEG byte stream.
func jpegWithOrientation(t *testing.T, im image.Image, orientation byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, im, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	// A minimal TIFF: big-endian, IFD0 at offset 8 with one entry (0x0112 SHORT 1 value).
	tiff := []byte{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0}
	app1 := append([]byte("Exif\x00\x00"), tiff...)
	seg := []byte{0xFF, 0xE1, byte((len(app1) + 2) >> 8), byte(len(app1) + 2)}
	seg = append(seg, app1...)
	out := append([]byte{}, b[:2]...) // SOI
	out = append(out, seg...)
	out = append(out, b[2:]...)
	return out
}

func TestExifOrientation(t *testing.T) {
	im := solid(4, 2, color.White)
	for o := byte(1); o <= 8; o++ {
		if got := exifOrientation(jpegWithOrientation(t, im, o)); got != int(o) {
			t.Fatalf("orientation %d: got %d", o, got)
		}
	}
	var plain bytes.Buffer
	_ = jpeg.Encode(&plain, im, nil)
	if got := exifOrientation(plain.Bytes()); got != 1 {
		t.Fatalf("no exif: got %d, want 1", got)
	}
	if got := exifOrientation([]byte("not a jpeg")); got != 1 {
		t.Fatalf("garbage: got %d, want 1", got)
	}
}

func TestOrientRotates(t *testing.T) {
	im := solid(4, 2, color.White)
	for _, o := range []int{5, 6, 7, 8} {
		if b := orient(im, o).Bounds(); b.Dx() != 2 || b.Dy() != 4 {
			t.Fatalf("orientation %d: got %dx%d, want 2x4", o, b.Dx(), b.Dy())
		}
	}
	for _, o := range []int{1, 2, 3, 4} {
		if b := orient(im, o).Bounds(); b.Dx() != 4 || b.Dy() != 2 {
			t.Fatalf("orientation %d: got %dx%d, want 4x2", o, b.Dx(), b.Dy())
		}
	}
	// Orientation 6 (rotate 90° clockwise): the top-left pixel moves to the top-right.
	marked := solid(4, 2, color.White)
	marked.Set(0, 0, color.Black)
	r6 := orient(marked, 6)
	if r, g, b, _ := r6.At(1, 0).RGBA(); r != 0 || g != 0 || b != 0 {
		t.Fatal("orientation 6 must move the top-left pixel to the top-right")
	}
}

func TestThumbnail(t *testing.T) {
	cases := []struct{ w, h, wantW, wantH int }{
		{1600, 1200, 480, 360}, // landscape
		{600, 1800, 160, 480},  // portrait
		{100, 50, 100, 50},     // smaller than the cap: unchanged
	}
	for _, c := range cases {
		var buf bytes.Buffer
		if err := png.Encode(&buf, solid(c.w, c.h, color.Black)); err != nil {
			t.Fatal(err)
		}
		th, err := Thumbnail(buf.Bytes(), "image/png")
		if err != nil {
			t.Fatalf("%dx%d: %v", c.w, c.h, err)
		}
		cfg, _, err := image.DecodeConfig(bytes.NewReader(th.JPEG))
		if err != nil {
			t.Fatalf("thumbnail is not a decodable JPEG: %v", err)
		}
		if cfg.Width != c.wantW || cfg.Height != c.wantH || th.Width != c.w || th.Height != c.h {
			t.Fatalf("%dx%d: thumb %dx%d (want %dx%d), original %dx%d", c.w, c.h, cfg.Width, cfg.Height, c.wantW, c.wantH, th.Width, th.Height)
		}
	}
	// A rotated JPEG reports the ORIENTED original size.
	th, err := Thumbnail(jpegWithOrientation(t, solid(40, 20, color.White), 6), "image/jpeg")
	if err != nil {
		t.Fatal(err)
	}
	if th.Width != 20 || th.Height != 40 {
		t.Fatalf("oriented size: got %dx%d, want 20x40", th.Width, th.Height)
	}
	if _, err := Thumbnail([]byte("nope"), "image/png"); err == nil {
		t.Fatal("garbage must fail")
	}
}

func TestThumbnailTooManyPixels(t *testing.T) {
	// A PNG header that claims 9000x9000 (81 MP) must be refused before a decode. image/png
	// checks the IHDR CRC in DecodeConfig, so the hacked header needs a correct CRC.
	var buf bytes.Buffer
	_ = png.Encode(&buf, solid(1, 1, color.Black))
	b := buf.Bytes()
	// Bytes 8..12 length, 12..16 "IHDR", 16..29 the 13 data bytes, 29..33 the CRC.
	copy(b[16:20], []byte{0, 0, 0x23, 0x28})
	copy(b[20:24], []byte{0, 0, 0x23, 0x28})
	binary.BigEndian.PutUint32(b[29:33], crc32.ChecksumIEEE(b[12:29]))
	if _, err := Thumbnail(b, "image/png"); err != ErrTooManyPixels {
		t.Fatalf("got %v, want ErrTooManyPixels", err)
	}
}

func TestResize(t *testing.T) {
	cases := []struct{ w, h, side, wantW, wantH int }{
		{2400, 1800, 1200, 1200, 900}, // landscape
		{900, 2700, 1200, 400, 1200},  // portrait
		{800, 600, 1200, 800, 600},    // smaller than the cap: never scaled up
	}
	for _, c := range cases {
		var buf bytes.Buffer
		if err := png.Encode(&buf, solid(c.w, c.h, color.Black)); err != nil {
			t.Fatal(err)
		}
		out, err := Resize(buf.Bytes(), "image/png", c.side, 82)
		if err != nil {
			t.Fatalf("%dx%d: %v", c.w, c.h, err)
		}
		cfg, format, err := image.DecodeConfig(bytes.NewReader(out.JPEG))
		if err != nil || format != "jpeg" {
			t.Fatalf("not a JPEG: %v %s", err, format)
		}
		if cfg.Width != c.wantW || cfg.Height != c.wantH {
			t.Fatalf("%dx%d → %dx%d, want %dx%d", c.w, c.h, cfg.Width, cfg.Height, c.wantW, c.wantH)
		}
	}
	// The orientation is kept: a 40x20 JPEG rotated 90° comes out 10x20 at side 20.
	out, err := Resize(jpegWithOrientation(t, solid(40, 20, color.White), 6), "image/jpeg", 20, 82)
	if err != nil {
		t.Fatal(err)
	}
	cfg, _, _ := image.DecodeConfig(bytes.NewReader(out.JPEG))
	if cfg.Width != 10 || cfg.Height != 20 || out.Width != 20 || out.Height != 40 {
		t.Fatalf("oriented: got %dx%d (original %dx%d), want 10x20 (20x40)", cfg.Width, cfg.Height, out.Width, out.Height)
	}
}
