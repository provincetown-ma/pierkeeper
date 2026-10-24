package insurance

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// maxLen bounds every text field (the schema cannot: string constraints are not supported).
const maxLen = 200

// maxWarnings is the maximum number of model warnings to include in the draft notes.
// Each warning is at most 200 characters. The draft notes also include any other issues
// (bad dates, expiry check, invalid money), so the total notes may exceed maxWarnings.
// The prompt asks for at most three; five is the hard bound.
const maxWarnings = 5

// dateLayouts are the prints a certificate uses; the first is what the schema asks for.
var dateLayouts = []string{"2006-01-02", "Jan 2, 2006", "January 2, 2006", "01/02/2006", "1/2/2006", "2 Jan 2006", "02 Jan 2006"}

// Normalize turns the model's answer into the draft the person sees: trimmed, bounded,
// dates as YYYY-MM-DD, money in cents, plus the notes. today is a UTC instant; the expiry
// comparison uses the UTC calendar day.
func Normalize(raw RawAnswer, today time.Time) Draft {
	if !raw.IsProofOfInsurance {
		return Draft{Notes: []string{"This does not look like a certificate of insurance. Type the details."}}
	}
	d := Draft{Readable: true}
	f := &d.Fields
	f.InsuredName = cleanText(raw.InsuredName)
	f.Provider = cleanText(raw.Provider)
	f.PolicyNumber = cleanText(raw.PolicyNumber)
	f.VesselName = cleanText(raw.VesselName)
	f.HullID = cleanText(raw.HullID)
	f.AgentName = cleanText(raw.AgentName)
	f.AgentPhone = cleanText(raw.AgentPhone)
	f.AgentEmail = cleanText(raw.AgentEmail)
	var note string
	f.EffectiveDate, note = cleanDate(raw.EffectiveDate, "effective date")
	d.Notes = appendNote(d.Notes, note)
	f.ExpiryDate, note = cleanDate(raw.ExpiryDate, "expiry date")
	d.Notes = appendNote(d.Notes, note)
	if raw.LiabilityLimitDollars != nil && !math.IsNaN(*raw.LiabilityLimitDollars) && !math.IsInf(*raw.LiabilityLimitDollars, 0) {
		if *raw.LiabilityLimitDollars < 0 || *raw.LiabilityLimitDollars >= 1e12 {
			d.Notes = append(d.Notes, "We could not read the liability limit. Check it.")
		} else {
			c := int64(math.Round(*raw.LiabilityLimitDollars * 100))
			f.LiabilityLimitCents = &c
		}
	}
	if f.EffectiveDate != nil && f.ExpiryDate != nil && *f.ExpiryDate < *f.EffectiveDate {
		d.Notes = append(d.Notes, "The dates look reversed. Check them.")
	}
	if f.ExpiryDate != nil {
		if exp, err := time.Parse("2006-01-02", *f.ExpiryDate); err == nil && exp.Before(today.Truncate(24*time.Hour)) {
			d.Notes = append(d.Notes, "This certificate expired on "+exp.Format("Jan 2, 2006")+".")
		}
	}
	added := 0
	for _, w := range raw.Warnings {
		if added >= maxWarnings {
			break
		}
		if cleaned := cleanText(&w); cleaned != nil {
			d.Notes = append(d.Notes, *cleaned)
			added++
		}
	}
	return d
}

// Unreadable is the draft for a read that failed: nothing found, one note.
func Unreadable() Draft {
	return Draft{Notes: []string{"We could not read this certificate. Type the details."}}
}

func cleanText(p *string) *string {
	if p == nil {
		return nil
	}
	s := strings.ToValidUTF8(strings.ReplaceAll(*p, "\x00", ""), "")
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return nil
	}
	s = cut(s, maxLen)
	return &s
}

// cleanDate parses the model's date in any accepted print; invalid → nil + a note.
func cleanDate(p *string, what string) (*string, string) {
	if p == nil || strings.TrimSpace(*p) == "" {
		return nil, ""
	}
	s := strings.TrimSpace(*p)
	for _, l := range dateLayouts {
		if t, err := time.Parse(l, s); err == nil {
			out := t.Format("2006-01-02")
			return &out, ""
		}
	}
	return nil, fmt.Sprintf("We could not read the %s (%q). Check it.", what, cut(s, 40))
}

func cut(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func appendNote(notes []string, n string) []string {
	if n == "" {
		return notes
	}
	return append(notes, n)
}
