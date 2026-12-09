package permits

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func buildTestXLSX(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func validFeeSheetXLSX(t *testing.T) []byte {
	t.Helper()
	return buildTestXLSX(t, map[string]string{
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>`,
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Fees" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
		"xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Name</t></si><si><t>Price</t></si><si><t>Billing Period</t></si><si><t>GL Code</t></si><si><t>Spatial Mode</t></si><si><t>Kayak Rack</t></si><si><t>4200-KAYAK</t></si><si><t>inventory</t></si></sst>`,
		"xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
			`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row>` +
			`<row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2"><v>120.5</v></c><c r="C2" t="inlineStr"><is><t>seasonal</t></is></c><c r="D2" t="s"><v>6</v></c><c r="E2" t="s"><v>7</v></c></row>` +
			`<row r="3"><c r="A3" t="str"><v>Transient Slip</v></c><c r="B3" t="inlineStr"><is><t>$8.50/ft</t></is></c><c r="C3" t="inlineStr"><is><t>daily</t></is></c><c r="D3" t="inlineStr"><is><t>4100-SLIPS</t></is></c><c r="E3" t="inlineStr"><is><t>inventory</t></is></c></row>` +
			`</sheetData></worksheet>`,
	})
}

func TestWriteFeeSheetTemplateCSV(t *testing.T) {
	var buf bytes.Buffer
	if err := WriteFeeSheetTemplateCSV(&buf); err != nil {
		t.Fatalf("WriteFeeSheetTemplateCSV: %v", err)
	}
	b := buf.Bytes()
	if !bytes.HasPrefix(b, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatal("template must start with UTF-8 BOM")
	}
	rows, err := parseFeeSheetCSV(b)
	if err != nil {
		t.Fatalf("template must parse cleanly: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("want 2 example rows, got %d", len(rows))
	}
	if rows[0].Name != "Kayak Rack" || rows[0].PriceCents != 12000 || rows[0].PricingMode != "flat" {
		t.Fatalf("row 0 mismatch: %+v", rows[0])
	}
	if rows[1].Name != "Transient Slip" || rows[1].PriceCents != 450 || rows[1].PricingMode != "per_foot" || !rows[1].RequiresVessel {
		t.Fatalf("row 1 mismatch: %+v", rows[1])
	}
}

func TestDetectFeeSheetUpload(t *testing.T) {
	if _, _, err := DetectFeeSheetUpload("empty.csv", nil); err == nil {
		t.Fatal("expected error for empty upload")
	}
	oversized := bytes.Repeat([]byte("a"), int(FeeSheetMaxUploadBytes)+1)
	if _, _, err := DetectFeeSheetUpload("big.csv", oversized); err == nil {
		t.Fatal("expected error for oversized upload")
	}
	if _, _, err := DetectFeeSheetUpload("legacy.xls", []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0}); err == nil {
		t.Fatal("expected error for legacy .xls")
	}
	if _, _, err := DetectFeeSheetUpload("fake.pdf", []byte("not a pdf")); err == nil {
		t.Fatal("expected error for mismatched .pdf")
	}
	if _, _, err := DetectFeeSheetUpload("bad.gif", []byte("GIF89a\x01\x00\x01\x00")); err == nil {
		t.Fatal("expected error for unsupported gif")
	}
	if _, _, err := DetectFeeSheetUpload("xss.csv", []byte("<svg onload=alert(1)>")); err == nil {
		t.Fatal("expected error for svg masquerading as csv")
	}
	if fmt, ct, err := DetectFeeSheetUpload("sheet.pdf", []byte("%PDF-1.4 sample")); err != nil || fmt != FeeSheetFormatPDF || ct != "application/pdf" {
		t.Fatalf("pdf detection failed: %v %v %v", fmt, ct, err)
	}
	if fmt, ct, err := DetectFeeSheetUpload("photo.png", []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 'I', 'H', 'D', 'R'}); err != nil || fmt != FeeSheetFormatImage || ct != "image/png" {
		t.Fatalf("png detection failed: %v %v %v", fmt, ct, err)
	}
	if fmt, ct, err := DetectFeeSheetUpload("photo.jpg", []byte{0xff, 0xd8, 0xff, 0xe0, 0, 16, 'J', 'F', 'I', 'F', 0, 1}); err != nil || fmt != FeeSheetFormatImage || ct != "image/jpeg" {
		t.Fatalf("jpeg detection failed: %v %v %v", fmt, ct, err)
	}
	if fmt, _, err := DetectFeeSheetUpload("fees.xlsx", validFeeSheetXLSX(t)); err != nil || fmt != FeeSheetFormatXLSX {
		t.Fatalf("xlsx detection failed: %v %v", fmt, err)
	}
	// Random zip without xl/ must be rejected.
	plainZip := buildTestXLSX(t, map[string]string{"hello.txt": "world"})
	if _, _, err := DetectFeeSheetUpload("fees.xlsx", plainZip); err == nil {
		t.Fatal("expected error for non-xlsx zip")
	}
}

func TestParseFeeSheetCSVAndXLSX(t *testing.T) {
	csvData := "\ufeffTown Fee Schedule\r\n" +
		"Permit Type,Fee,Frequency,Minimum,GL,Where,Fields\r\n" +
		"\"Dinghy, Dock\",\"$150.00\",yearly,,4300-DOCK,locations,\"Registration:text, Insurance:document\"\r\n" +
		"Mooring Per Foot,$10.00/ft,season,$200.00,4000-MOORING,none,\r\n"
	rows, err := parseFeeSheetCSV([]byte(csvData))
	if err != nil {
		t.Fatalf("parseFeeSheetCSV: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("want 2 csv rows, got %d", len(rows))
	}
	if rows[0].Name != "Dinghy, Dock" || rows[0].PriceCents != 15000 || rows[0].BillingPeriod != "annual" || len(rows[0].RequiredFields) != 2 {
		t.Fatalf("csv row 0: %+v", rows[0])
	}
	if rows[0].RequiredFields[1].Type != "document" || rows[0].RequiredFields[1].Label != "Insurance" {
		t.Fatalf("csv row 0 field 1: %+v", rows[0].RequiredFields[1])
	}
	if rows[1].PricingMode != "per_foot" || rows[1].MinimumChargeCents != 20000 || !rows[1].RequiresVessel || rows[1].BillingPeriod != "seasonal" {
		t.Fatalf("csv row 1: %+v", rows[1])
	}

	xlsxRows, err := parseFeeSheetXLSX(validFeeSheetXLSX(t))
	if err != nil {
		t.Fatalf("parseFeeSheetXLSX: %v", err)
	}
	if len(xlsxRows) != 2 {
		t.Fatalf("want 2 xlsx rows, got %d", len(xlsxRows))
	}
	if xlsxRows[0].Name != "Kayak Rack" || xlsxRows[0].PriceCents != 12050 || xlsxRows[0].BillingPeriod != "seasonal" || xlsxRows[0].GLCodeHint != "4200-KAYAK" {
		t.Fatalf("xlsx row 0: %+v", xlsxRows[0])
	}
	if xlsxRows[1].Name != "Transient Slip" || xlsxRows[1].PriceCents != 850 || xlsxRows[1].PricingMode != "per_foot" {
		t.Fatalf("xlsx row 1: %+v", xlsxRows[1])
	}

	// XXE / DOCTYPE declaration inside xlsx must be rejected.
	xxe := buildTestXLSX(t, map[string]string{
		"[Content_Types].xml": `<?xml version="1.0"?><Types/>`,
		"xl/worksheets/sheet1.xml": `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet><sheetData><row><c><v>&xxe;</v></c></row></sheetData></worksheet>`,
	})
	if _, err := parseFeeSheetXLSX(xxe); err == nil {
		t.Fatal("expected error for XXE doctype in xlsx")
	}
}

func TestClaudeFeeSheetExtractor(t *testing.T) {
	var mode string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch mode {
		case "ok":
			resp := map[string]any{
				"id":          "msg_1",
				"type":        "message",
				"role":        "assistant",
				"model":       "claude-test",
				"stop_reason": "end_turn",
				"content": []map[string]any{{
					"type": "text",
					"text": `{"fileWarnings":["Handwritten total column ignored."],"rows":[{"name":"Guest Slip","description":"Overnight dockage","priceCents":600,"pricingMode":"per_foot","minimumChargeCents":6000,"requiresVessel":true,"billingPeriod":"daily","expirationMode":"billing_period","expirationIntervalMonths":0,"renewable":false,"renewalGraceDays":0,"glCodeHint":"4100-SLIPS","spatialModeHint":"inventory","standardConditions":"","requiredFields":[{"label":"Insurance","type":"document"}],"warnings":[]}]}`,
				}},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "bad_json":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": "msg_2", "type": "message", "role": "assistant", "stop_reason": "end_turn",
				"content": []map[string]any{{"type": "text", "text": "not json at all"}},
			})
		case "refusal":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": "msg_3", "type": "message", "role": "assistant", "stop_reason": "refusal",
				"content": []map[string]any{},
			})
		default:
			w.WriteHeader(http.StatusInternalServerError)
		}
	}))
	defer srv.Close()

	ext := NewClaudeFeeSheetExtractorWithConfig("claude-test", srv.URL, "test-key")
	mode = "ok"
	out, err := ext.Extract(context.Background(), FeeSheetExtractInput{
		Bytes:       []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a},
		ContentType: "image/png",
		Filename:    "fees.png",
	})
	if err != nil {
		t.Fatalf("Extract ok: %v", err)
	}
	if len(out.Rows) != 1 || out.Rows[0].Name != "Guest Slip" || out.Rows[0].PriceCents != 600 || out.Rows[0].PricingMode != "per_foot" {
		t.Fatalf("extracted rows: %+v", out)
	}
	if len(out.Warnings) != 1 || !strings.Contains(out.Warnings[0], "Handwritten") {
		t.Fatalf("extracted warnings: %+v", out.Warnings)
	}

	mode = "bad_json"
	if _, err := ext.Extract(context.Background(), FeeSheetExtractInput{
		Bytes: []byte{0xff, 0xd8, 0xff}, ContentType: "image/jpeg", Filename: "fees.jpg",
	}); !errors.Is(err, ErrFeeSheetUnreadable) {
		t.Fatalf("bad_json: want ErrFeeSheetUnreadable, got %v", err)
	}

	mode = "refusal"
	if _, err := ext.Extract(context.Background(), FeeSheetExtractInput{
		Bytes: []byte{0xff, 0xd8, 0xff}, ContentType: "image/jpeg", Filename: "fees.jpg",
	}); !errors.Is(err, ErrFeeSheetUnreadable) {
		t.Fatalf("refusal: want ErrFeeSheetUnreadable, got %v", err)
	}

	// Corrupt PDF is rejected locally by pdfcpu before calling Anthropic.
	if _, err := ext.Extract(context.Background(), FeeSheetExtractInput{
		Bytes: []byte("%PDF-1.4 corrupt"), ContentType: "application/pdf", Filename: "bad.pdf",
	}); !errors.Is(err, ErrFeeSheetUnreadable) {
		t.Fatalf("corrupt pdf: want ErrFeeSheetUnreadable, got %v", err)
	}

	// HTTP 500 error triggers summarizeFeeSheetAIError.
	mode = "err"
	if _, err := ext.Extract(context.Background(), FeeSheetExtractInput{
		Bytes: []byte{0xff, 0xd8, 0xff}, ContentType: "image/jpeg", Filename: "fees.jpg",
	}); !errors.Is(err, ErrFeeSheetUnreadable) {
		t.Fatalf("500 err: want ErrFeeSheetUnreadable, got %v", err)
	}
}

func TestFeeSheetNormalizationHelpers(t *testing.T) {
	// Test all billing period, expiration mode, pricing mode, money, bool, and spatial inference branches.
	csvData := "name,price,pricingMode,requiresVessel,billingPeriod,expirationMode,expirationIntervalMonths,renewable,renewalGraceDays,active,spatialMode,requiredFields\n" +
		"Daily Pass,free,flat,false,daily,none,0,no,0,false,area,\"Notes:text, Date:date, Flag:bool, Choice:select\"\n" +
		"Weekly Pass,$15.00,unknown,maybe,weekly,calendar_year_end,0,yes,7,true,mooring,Bad:\n" +
		"Monthly Pass,25,flat,0,monthly,interval,0,1,0,1,weird,\n" +
		"One Time Pass,10,flat,0,one_time,weird,0,0,0,1,,\n" +
		"Beach Zone Pass,30,flat,0,unknown,billing_period,0,0,0,1,,\n"
	rows, err := parseFeeSheetCSV([]byte(csvData))
	if err != nil {
		t.Fatalf("parseFeeSheetCSV: %v", err)
	}
	if len(rows) != 5 {
		t.Fatalf("want 5 rows, got %d", len(rows))
	}
	if rows[0].PriceCents != 0 || rows[0].BillingPeriod != "daily" || rows[0].ExpirationMode != "none" || rows[0].Active || len(rows[0].RequiredFields) != 4 {
		t.Fatalf("row 0: %+v", rows[0])
	}
	if rows[1].BillingPeriod != "weekly" || rows[1].ExpirationMode != "calendar_year_end" || !rows[1].Renewable || rows[1].RenewalGraceDays != 7 {
		t.Fatalf("row 1: %+v", rows[1])
	}
	if rows[2].BillingPeriod != "monthly" || rows[2].ExpirationMode != "interval" || rows[2].ExpirationIntervalMonths != 12 {
		t.Fatalf("row 2: %+v", rows[2])
	}
	if rows[3].BillingPeriod != "one_time" {
		t.Fatalf("row 3: %+v", rows[3])
	}
	if rows[4].BillingPeriod != "annual" {
		t.Fatalf("row 4: %+v", rows[4])
	}
	if got, _ := suggestSpatialMode("", "Beach Zone Pass", "Sandy beach access", nil); got != "area" {
		t.Fatalf("expected area inference, got %q", got)
	}
	if got, _ := suggestSpatialMode("", "Kayak Storage", "", nil); got != "inventory" {
		t.Fatalf("expected inventory inference, got %q", got)
	}
	if got, _ := suggestSpatialMode("mooring", "Guest Pass", "", nil); got != "none" {
		t.Fatalf("expected non-mooring fallback for mooring hint, got %q", got)
	}
	if got, _ := suggestSpatialMode("unknown-hint", "Slip Pass", "", nil); got != "inventory" {
		t.Fatalf("expected inventory inference on unknown hint, got %q", got)
	}
}
