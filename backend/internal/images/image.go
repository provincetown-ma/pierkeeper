// Package images makes the thumbnails of uploaded photos (vessel photos, profile photos):
// decode, EXIF orientation, scale, JPEG. Pure.
package images

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/jpeg"
	_ "image/png" // the PNG decoder

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp" // the WebP decoder
)

// ThumbSide is the longest side of a thumbnail, in pixels.
const ThumbSide = 480

// MaxPixels guards the decode: a photo with more pixels is refused before it is decoded.
const MaxPixels = 40_000_000

var ErrTooManyPixels = errors.New("photo has too many pixels")

// Thumb is a generated thumbnail plus the ORIENTED size of the original.
type Thumb struct {
	JPEG          []byte
	Width, Height int
}

// Thumbnail decodes b (JPEG, PNG or WebP), applies a JPEG's EXIF orientation, scales the
// longest side down to ThumbSide (never up) and encodes a JPEG. Pure.
func Thumbnail(b []byte, contentType string) (Thumb, error) {
	return Resize(b, contentType, ThumbSide, 85)
}

// Resize decodes b (JPEG, PNG or WebP), applies a JPEG's EXIF orientation, scales the
// longest side down to longestSide (never up) and encodes a JPEG at quality. Width and
// Height in the result are the ORIENTED size of the original. Pure.
func Resize(b []byte, contentType string, longestSide, quality int) (Thumb, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return Thumb{}, err
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > MaxPixels {
		return Thumb{}, ErrTooManyPixels
	}
	im, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return Thumb{}, err
	}
	if contentType == "image/jpeg" {
		im = orient(im, exifOrientation(b))
	}
	if longestSide < 1 {
		longestSide = ThumbSide
	}
	if quality < 1 || quality > 100 {
		quality = 85
	}
	w, h := im.Bounds().Dx(), im.Bounds().Dy()
	tw, th := w, h
	if w > longestSide || h > longestSide {
		if w >= h {
			tw, th = longestSide, max(1, h*longestSide/w)
		} else {
			tw, th = max(1, w*longestSide/h), longestSide
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, tw, th))
	draw.CatmullRom.Scale(dst, dst.Bounds(), im, im.Bounds(), draw.Over, nil)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: quality}); err != nil {
		return Thumb{}, err
	}
	return Thumb{JPEG: out.Bytes(), Width: w, Height: h}, nil
}

// orient applies an EXIF orientation (1–8) to im. Orientations 5–8 swap width and height.
func orient(im image.Image, o int) image.Image {
	if o < 2 || o > 8 {
		return im
	}
	b := im.Bounds()
	w, h := b.Dx(), b.Dy()
	var dst *image.RGBA
	if o >= 5 {
		dst = image.NewRGBA(image.Rect(0, 0, h, w))
	} else {
		dst = image.NewRGBA(image.Rect(0, 0, w, h))
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			c := im.At(b.Min.X+x, b.Min.Y+y)
			switch o {
			case 2: // mirror horizontal
				dst.Set(w-1-x, y, c)
			case 3: // rotate 180
				dst.Set(w-1-x, h-1-y, c)
			case 4: // mirror vertical
				dst.Set(x, h-1-y, c)
			case 5: // transpose
				dst.Set(y, x, c)
			case 6: // rotate 90 clockwise
				dst.Set(h-1-y, x, c)
			case 7: // transverse
				dst.Set(h-1-y, w-1-x, c)
			case 8: // rotate 270 clockwise
				dst.Set(y, w-1-x, c)
			}
		}
	}
	return dst
}

// exifOrientation reads the EXIF orientation tag (0x0112) of a JPEG. It walks the JPEG
// segments to APP1 "Exif", then IFD0 of the TIFF header. Anything unexpected → 1 (normal).
func exifOrientation(b []byte) int {
	if len(b) < 4 || b[0] != 0xFF || b[1] != 0xD8 {
		return 1
	}
	i := 2
	for i+4 <= len(b) && b[i] == 0xFF {
		marker := b[i+1]
		if marker == 0xD8 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
			i += 2
			continue
		}
		if marker == 0xDA || marker == 0xD9 { // start of scan / end: no EXIF after this
			return 1
		}
		size := int(binary.BigEndian.Uint16(b[i+2:]))
		if size < 2 || i+2+size > len(b) {
			return 1
		}
		if marker == 0xE1 && size >= 8+6 && bytes.Equal(b[i+4:i+10], []byte("Exif\x00\x00")) {
			return tiffOrientation(b[i+10 : i+2+size])
		}
		i += 2 + size
	}
	return 1
}

// tiffOrientation reads tag 0x0112 from IFD0 of a TIFF block (the EXIF payload).
func tiffOrientation(t []byte) int {
	if len(t) < 8 {
		return 1
	}
	var bo binary.ByteOrder
	switch string(t[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return 1
	}
	if bo.Uint16(t[2:]) != 42 {
		return 1
	}
	ifd := int(bo.Uint32(t[4:]))
	if ifd < 0 || ifd+2 > len(t) {
		return 1
	}
	n := int(bo.Uint16(t[ifd:]))
	for k := 0; k < n; k++ {
		e := ifd + 2 + k*12
		if e+12 > len(t) {
			return 1
		}
		if bo.Uint16(t[e:]) == 0x0112 && bo.Uint16(t[e+2:]) == 3 {
			v := int(bo.Uint16(t[e+8:]))
			if v >= 1 && v <= 8 {
				return v
			}
			return 1
		}
	}
	return 1
}
