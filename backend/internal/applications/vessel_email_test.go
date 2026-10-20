package applications

import (
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/email"
	"github.com/arelenglish/harbor_master/backend/internal/vessels"
)

func TestVesselMessageEmailWords(t *testing.T) {
	msg := vessels.VesselMessageEmail{
		Kind: vessels.EmailKindMessage, VesselName: "Sea Breeze", AuthorName: "Boss Admin",
		Body: "Your pennant is chafed.\n\nPlease check it.", AsksReply: true, PhotoCount: 7,
		Inline: make([]auth.InlineImage, 5),
	}
	if got := vesselMessageSubject("Provincetown", msg); got != "Provincetown harbormaster asked about Sea Breeze" {
		t.Fatal(got)
	}
	msg.AsksReply = false
	if got := vesselMessageSubject("Provincetown", msg); got != "Provincetown harbormaster: a message about Sea Breeze" {
		t.Fatal(got)
	}
	msg.AsksReply = true
	body := vesselMessageBody("Provincetown", msg)
	want := []string{
		"Boss Admin at Provincetown wrote to you about Sea Breeze:",
		"Your pennant is chafed.",
		"Please check it.",
		"The harbormaster asks you to reply. Open your vessel page to answer, and add photos if they help.",
		"There are 2 more photos on your vessel page.",
	}
	if strings.Join(body, "|") != strings.Join(want, "|") {
		t.Fatalf("body: %q", body)
	}
	shared := vessels.VesselMessageEmail{Kind: vessels.EmailKindPhotosShared, VesselName: "Sea Breeze", PhotoCount: 1, Inline: make([]auth.InlineImage, 1)}
	if got := vesselMessageSubject("Provincetown", shared); got != "Provincetown harbormaster shared a photo of Sea Breeze" {
		t.Fatal(got)
	}
	if got := vesselMessageBody("Provincetown", shared); len(got) != 1 || got[0] != "The harbormaster at Provincetown shared a photo of Sea Breeze with you." {
		t.Fatalf("shared body: %q", got)
	}
}

// TestVesselMessageEmailCID: the rendered HTML refers to each inline image by its ContentID.
func TestVesselMessageEmailCID(t *testing.T) {
	html, text := email.Render(email.Message{Heading: "x", Body: []string{"y"}, Images: []email.Image{{ContentID: "p1"}, {ContentID: "p2"}}})
	if !strings.Contains(html, `src="cid:p1"`) || !strings.Contains(html, `src="cid:p2"`) || !strings.Contains(text, "(2 photos attached)") {
		t.Fatalf("html/text: %s / %s", html, text)
	}
}

func TestVesselReplyAndItemWords(t *testing.T) {
	got := vesselReplyLine(vessels.VesselReplyNotice{OwnerName: "Jane Doe", VesselName: "Sea Breeze", Body: "Replaced it.", PhotoCount: 2})
	if got != "Jane Doe wrote about Sea Breeze: “Replaced it.” (2 photos)" {
		t.Fatal(got)
	}
	if got := vesselItemTitle("Sea Breeze", true, 1); got != "The harbormaster asked about Sea Breeze (1 photo)" {
		t.Fatal(got)
	}
	if got := vesselItemTitle("Sea Breeze", false, 0); got != "New message about Sea Breeze" {
		t.Fatal(got)
	}
}
