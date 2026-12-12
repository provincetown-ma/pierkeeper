package email

import "testing"

func TestRenderWithButton(t *testing.T) {
	html, text := Render(Message{
		Brand:   Brand{Name: "Provincetown Harbor", Color: "#16a34a"},
		Heading: "Set your password",
		Body:    []string{"Use the button below to set your password."},
		Button:  &Button{Text: "Set password", URL: "https://provincetown.harbormaster.boats/set-password?token=abc123"},
	})
	for _, want := range []string{
		"Provincetown Harbor", // brand name in header + footer
		"#16a34a",             // brand color applied
		"Set your password",   // heading
		"token=abc123",        // link present in HTML
		"Set password",        // button label
	} {
		if !contains(html, want) {
			t.Errorf("html missing %q", want)
		}
	}
	// Text alternative keeps the URL (so plaintext clients + token extraction work).
	if !contains(text, "token=abc123") || !contains(text, "Set your password") {
		t.Errorf("text body missing heading/url:\n%s", text)
	}
}

func TestRenderDefaultsBrand(t *testing.T) {
	html, _ := Render(Message{Heading: "Hi", Body: []string{"Body."}})
	if !contains(html, "PierKeeper") || !contains(html, DefaultBrand.Color) {
		t.Errorf("expected default PierKeeper brand, got:\n%s", html)
	}
}

func TestRenderNoButton(t *testing.T) {
	html, text := Render(Message{
		Brand:   Brand{Name: "X", Color: "#000000"},
		Heading: "Update",
		Body:    []string{"Your application was approved."},
	})
	if contains(html, "<a href") {
		t.Error("expected no button link when Button is nil")
	}
	if !contains(text, "approved") {
		t.Error("text body missing message")
	}
}

func contains(s, sub string) bool {
	return len(s) >= len(sub) && indexOf(s, sub) >= 0
}

func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

func TestRenderInlineImages(t *testing.T) {
	html, text := Render(Message{
		Heading: "A message about Sea Breeze",
		Body:    []string{"Your bow line is chafed."},
		Images:  []Image{{ContentID: "p1", Alt: "Photo 1"}, {ContentID: "p2", Alt: "Photo 2", Width: 300}},
	})
	for _, want := range []string{`src="cid:p1"`, `src="cid:p2"`, `alt="Photo 1"`, `width="536"`, `width="300"`} {
		if !contains(html, want) {
			t.Errorf("html missing %q", want)
		}
	}
	if contains(html, "ZgotmplZ") {
		t.Error("html/template replaced the cid: URL")
	}
	if !contains(text, "(2 photos attached)") {
		t.Errorf("text missing the photo count: %q", text)
	}
	_, one := Render(Message{Images: []Image{{ContentID: "p1"}}})
	if !contains(one, "(1 photo attached)") {
		t.Errorf("text missing the single photo line: %q", one)
	}
	_, none := Render(Message{Body: []string{"x"}})
	if contains(none, "attached") {
		t.Error("no image, no line")
	}
}

// The footer links to the unsubscribe page when the message has one, and only then.
func TestRenderUnsubscribe(t *testing.T) {
	html, text := Render(Message{Heading: "Hi", Body: []string{"Body."}, Unsubscribe: "https://x.test/u?token=a&b=c"})
	if !contains(html, `href="https://x.test/u?token=a&amp;b=c"`) || !contains(html, ">Unsubscribe</a>") {
		t.Errorf("html has no unsubscribe link:\n%s", html)
	}
	if !contains(text, "Unsubscribe: https://x.test/u?token=a&b=c") {
		t.Errorf("text has no unsubscribe link:\n%s", text)
	}
	html, text = Render(Message{Heading: "Hi", Body: []string{"Body."}})
	if contains(html, "Unsubscribe") || contains(text, "Unsubscribe") {
		t.Error("a message with no unsubscribe address shows a link")
	}
}

func TestRenderButtonColorOverride(t *testing.T) {
	html, _ := Render(Message{
		Brand:   Brand{Name: "Provincetown Harbor", Color: "#0284c7"},
		Heading: "Time to renew",
		Body:    []string{"Your permit expires soon."},
		Button:  &Button{Text: "Renew your permit", URL: "https://pierkeeper.com/provincetown/permits/123", Color: "#C8197C"},
	})
	if !contains(html, "background:#0284c7") {
		t.Errorf("expected brand header color #0284c7 in html")
	}
	if !contains(html, "background:#C8197C") || !contains(html, "color:#C8197C") {
		t.Errorf("expected button color override #C8197C in html")
	}
}
