package images

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"image/jpeg"
	"image/png"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/image/webp"
)

const (
	// MaxLogoBytes is the maximum accepted upload size for an Authority logo (2 MB).
	MaxLogoBytes = 2 << 20
	// MaxLogoPixels bounds raster logo dimensions to prevent decompression bombs.
	MaxLogoPixels = 16_000_000
	// MaxSVGDimension bounds finite SVG width/height/viewBox units.
	MaxSVGDimension = 10_000.0
	// MaxSVGDepth bounds XML element nesting depth.
	MaxSVGDepth = 64
	// MaxSVGElements bounds total XML elements in an SVG upload.
	MaxSVGElements = 20_000
)

const svgNamespace = "http://www.w3.org/2000/svg"
const xlinkNamespace = "http://www.w3.org/1999/xlink"

// LogoValidationError marks a caller-fixable image/SVG validation failure.
type LogoValidationError struct {
	Message string
}

func (e *LogoValidationError) Error() string { return e.Message }

func badLogo(msg string) error {
	return &LogoValidationError{Message: msg}
}

// ValidatedLogo holds the validated (and for SVG, strictly sanitized) logo bytes and metadata.
type ValidatedLogo struct {
	Data        []byte
	ContentType string
	Ext         string
	SHA256      string
	Width       int
	Height      int
}

// ValidateAndSanitizeLogo detects the real image format from bytes, validates raster images
// (PNG, JPEG, WebP) by full decode, and strictly parses and sanitizes SVGs.
func ValidateAndSanitizeLogo(data []byte) (ValidatedLogo, error) {
	if len(data) == 0 {
		return ValidatedLogo{}, badLogo("Choose a logo file.")
	}
	if len(data) > MaxLogoBytes {
		return ValidatedLogo{}, badLogo("Logo file must be 2 MB or smaller.")
	}

	switch {
	case bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")):
		return validatePNG(data)
	case len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF:
		return validateJPEG(data)
	case len(data) >= 12 && bytes.Equal(data[0:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")):
		return validateWebP(data)
	case looksLikeSVG(data):
		return validateAndSanitizeSVG(data)
	default:
		return ValidatedLogo{}, badLogo("Upload a PNG, JPEG, WebP, or SVG logo.")
	}
}

func sumSHA256(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func validatePNG(data []byte) (ValidatedLogo, error) {
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return ValidatedLogo{}, badLogo("The PNG file is corrupt or invalid.")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > MaxLogoPixels {
		return ValidatedLogo{}, badLogo("That PNG image is too large. Use a smaller image.")
	}
	if _, err := png.Decode(bytes.NewReader(data)); err != nil {
		return ValidatedLogo{}, badLogo("The PNG file is corrupt or invalid.")
	}
	out := append([]byte(nil), data...)
	return ValidatedLogo{
		Data:        out,
		ContentType: "image/png",
		Ext:         ".png",
		SHA256:      sumSHA256(out),
		Width:       cfg.Width,
		Height:      cfg.Height,
	}, nil
}

func validateJPEG(data []byte) (ValidatedLogo, error) {
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return ValidatedLogo{}, badLogo("The JPEG file is corrupt or invalid.")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > MaxLogoPixels {
		return ValidatedLogo{}, badLogo("That JPEG image is too large. Use a smaller image.")
	}
	if _, err := jpeg.Decode(bytes.NewReader(data)); err != nil {
		return ValidatedLogo{}, badLogo("The JPEG file is corrupt or invalid.")
	}
	w, h := cfg.Width, cfg.Height
	if exifOrientation(data) >= 5 {
		w, h = h, w
	}
	out := append([]byte(nil), data...)
	return ValidatedLogo{
		Data:        out,
		ContentType: "image/jpeg",
		Ext:         ".jpg",
		SHA256:      sumSHA256(out),
		Width:       w,
		Height:      h,
	}, nil
}

func validateWebP(data []byte) (ValidatedLogo, error) {
	cfg, err := webp.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return ValidatedLogo{}, badLogo("The WebP file is corrupt or invalid.")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > MaxLogoPixels {
		return ValidatedLogo{}, badLogo("That WebP image is too large. Use a smaller image.")
	}
	if _, err := webp.Decode(bytes.NewReader(data)); err != nil {
		return ValidatedLogo{}, badLogo("The WebP file is corrupt or invalid.")
	}
	out := append([]byte(nil), data...)
	return ValidatedLogo{
		Data:        out,
		ContentType: "image/webp",
		Ext:         ".webp",
		SHA256:      sumSHA256(out),
		Width:       cfg.Width,
		Height:      cfg.Height,
	}, nil
}

func looksLikeSVG(data []byte) bool {
	if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return false
	}
	s := strings.TrimPrefix(string(data), "\xef\xbb\xbf")
	s = strings.TrimSpace(s)
	if !strings.HasPrefix(s, "<") {
		return false
	}
	lower := strings.ToLower(s)
	if strings.HasPrefix(lower, "<html") || strings.HasPrefix(lower, "<!doctype html") {
		return false
	}
	return strings.Contains(lower, "<svg")
}

var (
	svgFragmentRe    = regexp.MustCompile(`^#[A-Za-z_][A-Za-z0-9_.:-]*$`)
	svgInternalURLRe = regexp.MustCompile(`(?i)^url\(\s*(?:#[A-Za-z_][A-Za-z0-9_.:-]*|'#[A-Za-z_][A-Za-z0-9_.:-]*'|"#[A-Za-z_][A-Za-z0-9_.:-]*")\s*\)$`)
	svgLengthRe      = regexp.MustCompile(`^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|mm|cm|in)?$`)
)

var forbiddenSVGElements = map[string]bool{
	"script":           true,
	"foreignobject":    true,
	"iframe":           true,
	"frame":            true,
	"frameset":         true,
	"object":           true,
	"embed":            true,
	"applet":           true,
	"audio":            true,
	"video":            true,
	"source":           true,
	"track":            true,
	"canvas":           true,
	"image":            true,
	"feimage":          true,
	"a":                true,
	"animate":          true,
	"animatemotion":    true,
	"animatetransform": true,
	"animatecolor":     true,
	"set":              true,
	"handler":          true,
	"listener":         true,
	"discard":          true,
	"mpath":            true,
	"link":             true,
	"meta":             true,
	"base":             true,
	"form":             true,
	"input":            true,
	"button":           true,
	"textarea":         true,
	"select":           true,
	"html":             true,
	"body":             true,
	"head":             true,
	"div":              true,
	"span":             true,
	"img":              true,
}

var allowedSVGElements = map[string]string{
	"svg":                "svg",
	"g":                  "g",
	"defs":               "defs",
	"symbol":             "symbol",
	"use":                "use",
	"switch":             "switch",
	"path":               "path",
	"circle":             "circle",
	"ellipse":            "ellipse",
	"rect":               "rect",
	"line":               "line",
	"polyline":           "polyline",
	"polygon":            "polygon",
	"text":               "text",
	"tspan":              "tspan",
	"textpath":           "textPath",
	"lineargradient":     "linearGradient",
	"radialgradient":     "radialGradient",
	"stop":               "stop",
	"pattern":            "pattern",
	"clippath":           "clipPath",
	"mask":               "mask",
	"marker":             "marker",
	"filter":             "filter",
	"feblend":            "feBlend",
	"fecolormatrix":      "feColorMatrix",
	"fecomponenttransfer": "feComponentTransfer",
	"fecomposite":        "feComposite",
	"feconvolvematrix":   "feConvolveMatrix",
	"fediffuselighting":  "feDiffuseLighting",
	"fedisplacementmap":  "feDisplacementMap",
	"fedistantlight":     "feDistantLight",
	"fedropshadow":       "feDropShadow",
	"feflood":            "feFlood",
	"fefunca":            "feFuncA",
	"fefuncb":            "feFuncB",
	"fefuncg":            "feFuncG",
	"fefuncr":            "feFuncR",
	"fegaussianblur":     "feGaussianBlur",
	"femerge":            "feMerge",
	"femergenode":        "feMergeNode",
	"femorphology":       "feMorphology",
	"feoffset":           "feOffset",
	"fepointlight":       "fePointLight",
	"fespecularlighting": "feSpecularLighting",
	"fespotlight":        "feSpotLight",
	"fetile":             "feTile",
	"feturbulence":       "feTurbulence",
	"title":              "title",
	"desc":               "desc",
	"style":              "style",
}

var allowedSVGAttributes = map[string]string{
	"id":                  "id",
	"class":               "class",
	"viewbox":             "viewBox",
	"preserveaspectratio": "preserveAspectRatio",
	"width":               "width",
	"height":              "height",
	"x":                   "x",
	"y":                   "y",
	"x1":                  "x1",
	"y1":                  "y1",
	"x2":                  "x2",
	"y2":                  "y2",
	"cx":                  "cx",
	"cy":                  "cy",
	"r":                   "r",
	"rx":                  "rx",
	"ry":                  "ry",
	"fx":                  "fx",
	"fy":                  "fy",
	"fr":                  "fr",
	"d":                   "d",
	"points":              "points",
	"pathlength":          "pathLength",
	"fill":                "fill",
	"fill-opacity":        "fill-opacity",
	"fill-rule":           "fill-rule",
	"stroke":              "stroke",
	"stroke-width":        "stroke-width",
	"stroke-linecap":      "stroke-linecap",
	"stroke-linejoin":     "stroke-linejoin",
	"stroke-miterlimit":   "stroke-miterlimit",
	"stroke-dasharray":    "stroke-dasharray",
	"stroke-dashoffset":   "stroke-dashoffset",
	"stroke-opacity":      "stroke-opacity",
	"opacity":             "opacity",
	"transform":           "transform",
	"transform-origin":    "transform-origin",
	"gradientunits":       "gradientUnits",
	"gradienttransform":   "gradientTransform",
	"spreadmethod":        "spreadMethod",
	"offset":              "offset",
	"stop-color":          "stop-color",
	"stop-opacity":        "stop-opacity",
	"patternunits":        "patternUnits",
	"patterncontentunits": "patternContentUnits",
	"patterntransform":    "patternTransform",
	"clippathunits":       "clipPathUnits",
	"maskunits":           "maskUnits",
	"maskcontentunits":    "maskContentUnits",
	"clip-rule":           "clip-rule",
	"clip-path":           "clip-path",
	"mask":                "mask",
	"filter":              "filter",
	"filterunits":         "filterUnits",
	"primitiveunits":      "primitiveUnits",
	"stddeviation":        "stdDeviation",
	"in":                  "in",
	"in2":                 "in2",
	"result":              "result",
	"mode":                "mode",
	"type":                "type",
	"values":              "values",
	"k1":                  "k1",
	"k2":                  "k2",
	"k3":                  "k3",
	"k4":                  "k4",
	"operator":            "operator",
	"dx":                  "dx",
	"dy":                  "dy",
	"flood-color":         "flood-color",
	"flood-opacity":       "flood-opacity",
	"lighting-color":      "lighting-color",
	"text-anchor":         "text-anchor",
	"dominant-baseline":   "dominant-baseline",
	"alignment-baseline":  "alignment-baseline",
	"font-family":         "font-family",
	"font-size":           "font-size",
	"font-weight":         "font-weight",
	"font-style":          "font-style",
	"letter-spacing":      "letter-spacing",
	"startoffset":         "startOffset",
	"method":              "method",
	"spacing":             "spacing",
	"style":               "style",
	"markerwidth":         "markerWidth",
	"markerheight":        "markerHeight",
	"refx":                "refX",
	"refy":                "refY",
	"orient":              "orient",
	"markerunits":         "markerUnits",
	"marker-start":        "marker-start",
	"marker-mid":          "marker-mid",
	"marker-end":          "marker-end",
	"display":             "display",
	"visibility":          "visibility",
	"overflow":            "overflow",
	"color":               "color",
	"vector-effect":       "vector-effect",
	"shape-rendering":     "shape-rendering",
	"paint-order":         "paint-order",
	"role":                "role",
	"aria-label":          "aria-label",
	"aria-hidden":         "aria-hidden",
}

var urlFragmentAllowedAttrs = map[string]bool{
	"fill":         true,
	"stroke":       true,
	"clip-path":    true,
	"mask":         true,
	"filter":       true,
	"marker-start": true,
	"marker-mid":   true,
	"marker-end":   true,
}

var textSVGElements = map[string]bool{
	"text":     true,
	"tspan":    true,
	"textPath": true,
	"title":    true,
	"desc":     true,
	"style":    true,
}

type svgAttr struct {
	name  string
	value string
}

type svgNode struct {
	name     string
	attrs    []svgAttr
	children []*svgNode
	text     strings.Builder
	skip     bool // stripped metadata/editor subtree
}

func validateAndSanitizeSVG(data []byte) (ValidatedLogo, error) {
	if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return ValidatedLogo{}, badLogo("The SVG file is not valid UTF-8.")
	}
	raw := strings.TrimPrefix(string(data), "\xef\xbb\xbf")
	dec := xml.NewDecoder(strings.NewReader(raw))
	dec.Strict = true
	dec.Entity = map[string]string{}

	var root *svgNode
	var stack []*svgNode
	elementCount := 0
	usesXLink := false

	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return ValidatedLogo{}, badLogo("The SVG file is malformed XML.")
		}

		switch t := tok.(type) {
		case xml.Directive:
			return ValidatedLogo{}, badLogo("SVG files cannot contain DOCTYPE or ENTITY declarations.")
		case xml.ProcInst:
			if strings.EqualFold(t.Target, "xml") && root == nil {
				continue
			}
			return ValidatedLogo{}, badLogo("SVG files cannot contain XML processing instructions.")
		case xml.Comment:
			continue
		case xml.CharData:
			text := string(t)
			if len(stack) == 0 {
				if strings.TrimSpace(text) != "" {
					return ValidatedLogo{}, badLogo("SVG files cannot contain content outside the root <svg> element.")
				}
				continue
			}
			cur := stack[len(stack)-1]
			if cur.skip {
				continue
			}
			if cur.name == "style" {
				if err := validateSafeSVGCSS(text); err != nil {
					return ValidatedLogo{}, err
				}
				cur.text.WriteString(text)
				continue
			}
			if textSVGElements[cur.name] {
				cur.text.WriteString(text)
			} else if strings.TrimSpace(text) != "" {
				// Non-text container elements may have insignificant whitespace only; reject unexpected text?
				// Wait: harmless whitespace is already ignored; non-whitespace in e.g. <g> is ignored safely.
				continue
			}
		case xml.StartElement:
			elementCount++
			if elementCount > MaxSVGElements {
				return ValidatedLogo{}, badLogo("The SVG file has too many elements.")
			}
			if len(stack) >= MaxSVGDepth {
				return ValidatedLogo{}, badLogo("The SVG file is nested too deeply.")
			}
			localLower := strings.ToLower(t.Name.Local)
			if forbiddenSVGElements[localLower] {
				return ValidatedLogo{}, badLogo(fmt.Sprintf("SVG files cannot contain <%s>.", t.Name.Local))
			}

			// Validate attributes on every element (even skipped subtrees) so hidden on* payloads fail loudly.
			if err := rejectUnsafeSVGAttributes(t.Attr); err != nil {
				return ValidatedLogo{}, err
			}
			if len(stack) > 0 && !stack[len(stack)-1].skip && stack[len(stack)-1].name == "style" {
				return ValidatedLogo{}, badLogo("SVG <style> elements cannot contain child elements.")
			}

			if len(stack) == 0 {
				if root != nil {
					return ValidatedLogo{}, badLogo("SVG files must have a single root <svg> element.")
				}
				if localLower != "svg" {
					return ValidatedLogo{}, badLogo("The root element of an SVG must be <svg>.")
				}
				if t.Name.Space != "" && t.Name.Space != svgNamespace {
					return ValidatedLogo{}, badLogo("The root <svg> element must use the SVG namespace.")
				}
			}

			inSkipped := len(stack) > 0 && stack[len(stack)-1].skip
			if inSkipped {
				node := &svgNode{skip: true}
				stack = append(stack, node)
				continue
			}

			if t.Name.Space != "" && t.Name.Space != svgNamespace {
				node := &svgNode{skip: true}
				stack = append(stack, node)
				continue
			}

			canonName, allowed := allowedSVGElements[localLower]
			if !allowed {
				node := &svgNode{skip: true}
				stack = append(stack, node)
				continue
			}

			attrs, elemUsesXLink, err := sanitizeSVGAttributes(canonName, t.Attr)
			if err != nil {
				return ValidatedLogo{}, err
			}
			if elemUsesXLink {
				usesXLink = true
			}
			node := &svgNode{name: canonName, attrs: attrs}
			if root == nil {
				root = node
			} else {
				parent := stack[len(stack)-1]
				parent.children = append(parent.children, node)
			}
			stack = append(stack, node)
		case xml.EndElement:
			if len(stack) == 0 {
				return ValidatedLogo{}, badLogo("The SVG file is malformed XML.")
			}
			cur := stack[len(stack)-1]
			if !cur.skip && cur.name == "style" {
				if err := validateSafeSVGCSS(cur.text.String()); err != nil {
					return ValidatedLogo{}, err
				}
			}
			stack = stack[:len(stack)-1]
		}
	}

	if root == nil || len(stack) != 0 {
		return ValidatedLogo{}, badLogo("The SVG file must contain a complete <svg> element.")
	}

	w, h, err := normalizeRootSVGDimensions(root, usesXLink)
	if err != nil {
		return ValidatedLogo{}, err
	}

	var buf bytes.Buffer
	if err := writeSVGNode(&buf, root); err != nil {
		return ValidatedLogo{}, badLogo("Could not serialize the SVG file.")
	}
	out := buf.Bytes()
	return ValidatedLogo{
		Data:        out,
		ContentType: "image/svg+xml",
		Ext:         ".svg",
		SHA256:      sumSHA256(out),
		Width:       w,
		Height:      h,
	}, nil
}

func rejectUnsafeSVGAttributes(attrs []xml.Attr) error {
	for _, a := range attrs {
		localLower := strings.ToLower(strings.TrimSpace(a.Name.Local))
		if strings.HasPrefix(localLower, "on") {
			return badLogo(fmt.Sprintf("SVG files cannot contain event handler attribute %q.", a.Name.Local))
		}
		if localLower == "src" || localLower == "data" || localLower == "action" || localLower == "formaction" || localLower == "poster" || localLower == "background" {
			return badLogo(fmt.Sprintf("SVG files cannot contain attribute %q.", a.Name.Local))
		}
		if localLower == "href" {
			if !svgFragmentRe.MatchString(strings.TrimSpace(a.Value)) {
				return badLogo("SVG href attributes may only reference internal #id fragments.")
			}
		}
	}
	return nil
}

func sanitizeSVGAttributes(elemName string, attrs []xml.Attr) ([]svgAttr, bool, error) {
	out := make([]svgAttr, 0, len(attrs))
	seen := make(map[string]bool, len(attrs))
	usesXLink := false

	for _, a := range attrs {
		if a.Name.Space == "xmlns" || (a.Name.Space == "" && a.Name.Local == "xmlns") {
			continue
		}
		localLower := strings.ToLower(strings.TrimSpace(a.Name.Local))
		if localLower == "href" {
			val := strings.TrimSpace(a.Value)
			if !svgFragmentRe.MatchString(val) {
				return nil, false, badLogo("SVG href attributes may only reference internal #id fragments.")
			}
			if a.Name.Space != "" && a.Name.Space != xlinkNamespace && a.Name.Space != "xlink" {
				return nil, false, badLogo("SVG href attribute uses an unsupported namespace.")
			}
			attrName := "href"
			if a.Name.Space == xlinkNamespace || a.Name.Space == "xlink" {
				attrName = "xlink:href"
				usesXLink = true
			}
			if !seen[attrName] {
				seen[attrName] = true
				out = append(out, svgAttr{name: attrName, value: val})
			}
			continue
		}

		// Drop foreign editor namespace attributes (inkscape:, sodipodi:, etc.).
		if a.Name.Space != "" && a.Name.Space != svgNamespace {
			continue
		}

		canonAttr, ok := allowedSVGAttributes[localLower]
		if !ok {
			continue
		}
		// Root <svg> dimensions and namespace are re-emitted explicitly in normalizeRootSVGDimensions.
		if elemName == "svg" && (canonAttr == "width" || canonAttr == "height" || canonAttr == "viewBox") {
			// Still keep in out temporarily; normalizeRootSVGDimensions reads and replaces them.
		}

		val := a.Value
		if canonAttr == "style" {
			if err := validateSafeSVGCSS(val); err != nil {
				return nil, false, err
			}
		} else if urlFragmentAllowedAttrs[canonAttr] {
			if hasAnySchemeOrURL(val) && !svgInternalURLRe.MatchString(strings.TrimSpace(val)) {
				return nil, false, badLogo(fmt.Sprintf("SVG %s attribute cannot reference external URLs or scripts.", canonAttr))
			}
		} else {
			if hasAnySchemeOrURL(val) {
				return nil, false, badLogo(fmt.Sprintf("SVG %s attribute cannot contain URLs or script schemes.", canonAttr))
			}
		}

		if !seen[canonAttr] {
			seen[canonAttr] = true
			out = append(out, svgAttr{name: canonAttr, value: val})
		}
	}

	return out, usesXLink, nil
}

func validateSafeSVGCSS(raw string) error {
	if strings.ContainsAny(raw, "<>\\") {
		return badLogo("SVG styles cannot contain HTML tags or escape sequences.")
	}
	collapsed := collapseCSSWhitespaceAndComments(raw)
	if strings.Contains(collapsed, "url(") ||
		strings.Contains(collapsed, "image-set(") ||
		strings.Contains(collapsed, "expression(") ||
		strings.Contains(collapsed, "@import") ||
		strings.Contains(collapsed, "@charset") ||
		strings.Contains(collapsed, "-moz-binding") ||
		strings.Contains(collapsed, "behavior:") ||
		strings.Contains(collapsed, "javascript:") ||
		strings.Contains(collapsed, "vbscript:") ||
		strings.Contains(collapsed, "data:") {
		return badLogo("SVG styles cannot contain url(), @import, expression(), or script directives.")
	}
	return nil
}

func collapseCSSWhitespaceAndComments(raw string) string {
	// Remove CSS /* ... */ comments and ASCII whitespace/control characters so obfuscations like
	// "u/*x*/rl(" or "java\nscript:" are caught reliably.
	var b strings.Builder
	b.Grow(len(raw))
	for i := 0; i < len(raw); {
		if i+1 < len(raw) && raw[i] == '/' && raw[i+1] == '*' {
			end := strings.Index(raw[i+2:], "*/")
			if end < 0 {
				i = len(raw)
				break
			}
			i += 2 + end + 2
			continue
		}
		r, size := utf8.DecodeRuneInString(raw[i:])
		if !unicode.IsSpace(r) && !unicode.IsControl(r) {
			b.WriteRune(unicode.ToLower(r))
		}
		i += size
	}
	return b.String()
}

func hasAnySchemeOrURL(raw string) bool {
	collapsed := collapseCSSWhitespaceAndComments(raw)
	return strings.Contains(collapsed, "url(") ||
		strings.Contains(collapsed, "javascript:") ||
		strings.Contains(collapsed, "vbscript:") ||
		strings.Contains(collapsed, "data:") ||
		strings.Contains(collapsed, "http:") ||
		strings.Contains(collapsed, "https:") ||
		strings.Contains(collapsed, "expression(")
}

func normalizeRootSVGDimensions(root *svgNode, usesXLink bool) (int, int, error) {
	var rawWidth, rawHeight, rawViewBox string
	filtered := make([]svgAttr, 0, len(root.attrs)+4)
	for _, a := range root.attrs {
		switch a.name {
		case "width":
			rawWidth = a.value
		case "height":
			rawHeight = a.value
		case "viewBox":
			rawViewBox = a.value
		default:
			filtered = append(filtered, a)
		}
	}

	var vbW, vbH float64
	hasViewBox := false
	var canonViewBox string
	if strings.TrimSpace(rawViewBox) != "" {
		w, h, norm, err := parseViewBox(rawViewBox)
		if err != nil {
			return 0, 0, err
		}
		vbW, vbH = w, h
		canonViewBox = norm
		hasViewBox = true
	}

	var wVal, hVal float64
	hasW, hasH := false, false
	if strings.TrimSpace(rawWidth) != "" && !strings.Contains(rawWidth, "%") {
		v, err := parseSVGLength(rawWidth, "width")
		if err != nil {
			return 0, 0, err
		}
		wVal = v
		hasW = true
	} else if strings.Contains(rawWidth, "%") && !hasViewBox {
		return 0, 0, badLogo("SVG width percentage requires a valid finite viewBox.")
	}

	if strings.TrimSpace(rawHeight) != "" && !strings.Contains(rawHeight, "%") {
		v, err := parseSVGLength(rawHeight, "height")
		if err != nil {
			return 0, 0, err
		}
		hVal = v
		hasH = true
	} else if strings.Contains(rawHeight, "%") && !hasViewBox {
		return 0, 0, badLogo("SVG height percentage requires a valid finite viewBox.")
	}

	if !hasW && hasViewBox {
		wVal = vbW
		hasW = true
	}
	if !hasH && hasViewBox {
		hVal = vbH
		hasH = true
	}
	if !hasW || !hasH {
		return 0, 0, badLogo("SVG must specify finite positive width and height or a valid viewBox.")
	}

	finalAttrs := make([]svgAttr, 0, len(filtered)+5)
	finalAttrs = append(finalAttrs, svgAttr{name: "xmlns", value: svgNamespace})
	if usesXLink {
		finalAttrs = append(finalAttrs, svgAttr{name: "xmlns:xlink", value: xlinkNamespace})
	}
	finalAttrs = append(finalAttrs, svgAttr{name: "width", value: formatSVGNumber(wVal)})
	finalAttrs = append(finalAttrs, svgAttr{name: "height", value: formatSVGNumber(hVal)})
	if hasViewBox {
		finalAttrs = append(finalAttrs, svgAttr{name: "viewBox", value: canonViewBox})
	}
	finalAttrs = append(finalAttrs, filtered...)
	root.attrs = finalAttrs

	iw := max(1, int(math.Round(wVal)))
	ih := max(1, int(math.Round(hVal)))
	return iw, ih, nil
}

func parseViewBox(raw string) (float64, float64, string, error) {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), ",", " ")
	fields := strings.Fields(cleaned)
	if len(fields) != 4 {
		return 0, 0, "", badLogo("SVG viewBox must have 4 finite numbers.")
	}
	nums := make([]float64, 4)
	for i, f := range fields {
		v, err := strconv.ParseFloat(f, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
			return 0, 0, "", badLogo("SVG viewBox must contain finite numbers.")
		}
		nums[i] = v
	}
	if nums[2] <= 0 || nums[3] <= 0 || nums[2] > MaxSVGDimension || nums[3] > MaxSVGDimension {
		return 0, 0, "", badLogo("SVG viewBox width and height must be positive and finite.")
	}
	canon := fmt.Sprintf("%s %s %s %s", formatSVGNumber(nums[0]), formatSVGNumber(nums[1]), formatSVGNumber(nums[2]), formatSVGNumber(nums[3]))
	return nums[2], nums[3], canon, nil
}

func parseSVGLength(raw, attr string) (float64, error) {
	m := svgLengthRe.FindStringSubmatch(strings.TrimSpace(raw))
	if m == nil {
		return 0, badLogo(fmt.Sprintf("SVG %s must be a finite positive dimension.", attr))
	}
	v, err := strconv.ParseFloat(m[1], 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
		return 0, badLogo(fmt.Sprintf("SVG %s must be a finite positive dimension.", attr))
	}
	switch strings.ToLower(m[2]) {
	case "", "px":
	case "pt":
		v *= 96.0 / 72.0
	case "pc":
		v *= 16.0
	case "in":
		v *= 96.0
	case "cm":
		v *= 96.0 / 2.54
	case "mm":
		v *= 96.0 / 25.4
	}
	if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 || v > MaxSVGDimension {
		return 0, badLogo(fmt.Sprintf("SVG %s must be between 1 and %d pixels.", attr, int(MaxSVGDimension)))
	}
	return v, nil
}

func formatSVGNumber(v float64) string {
	return strconv.FormatFloat(v, 'f', -1, 64)
}

func writeSVGNode(buf *bytes.Buffer, n *svgNode) error {
	buf.WriteByte('<')
	buf.WriteString(n.name)
	for _, a := range n.attrs {
		buf.WriteByte(' ')
		buf.WriteString(a.name)
		buf.WriteString(`="`)
		if err := xml.EscapeText(buf, []byte(a.value)); err != nil {
			return err
		}
		buf.WriteByte('"')
	}
	buf.WriteByte('>')
	if txt := n.text.String(); txt != "" {
		if err := xml.EscapeText(buf, []byte(txt)); err != nil {
			return err
		}
	}
	for _, c := range n.children {
		if err := writeSVGNode(buf, c); err != nil {
			return err
		}
	}
	buf.WriteString("</")
	buf.WriteString(n.name)
	buf.WriteByte('>')
	return nil
}
