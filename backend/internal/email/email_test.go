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
		"Provincetown Harbor",                    // brand name in header + footer
		"#16a34a",                                // brand color applied
		"Set your password",                      // heading
		"token=abc123",                           // link present in HTML
		"Set password",                           // button label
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
	if !contains(html, "HarborMaster") || !contains(html, DefaultBrand.Color) {
		t.Errorf("expected default HarborMaster brand, got:\n%s", html)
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
