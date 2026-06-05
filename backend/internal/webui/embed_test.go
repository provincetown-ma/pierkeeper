package webui

import (
	"strings"
	"testing"

	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

const sampleIndex = `<title>HarborMaster — municipal harbor and mooring management</title>` +
	`<meta property="og:title" content="HarborMaster — municipal harbor and mooring management" />` +
	`<meta property="og:description" content="Find, apply for, and manage moorings and permits for your municipality." />` +
	`<meta property="og:url" content="https://www.harbormaster.boats/" />` +
	`<meta property="og:image" content="https://www.harbormaster.boats/og-image.png" />`

func TestRenderHeadApex(t *testing.T) {
	out := string(renderHead([]byte(sampleIndex), "https://www.harbormaster.boats", nil))
	// no tenant: title/description stay default
	if !strings.Contains(out, "HarborMaster — municipal harbor and mooring management") {
		t.Fatalf("apex title missing: %s", out)
	}
	if strings.Contains(out, "harbor.app") {
		t.Fatalf("origin should be unchanged for apex host")
	}
}

func TestRenderHeadTenant(t *testing.T) {
	tn := &tenancy.Tenant{Name: "Provincetown"}
	out := string(renderHead([]byte(sampleIndex), "https://provincetown.harbor.app", tn))

	if !strings.Contains(out, "Provincetown Harbor — moorings") {
		t.Fatalf("tenant title not injected: %s", out)
	}
	if !strings.Contains(out, "moorings and permits in Provincetown.") {
		t.Fatalf("tenant description not injected: %s", out)
	}
	// og:image/og:url rebased to the tenant origin (absolute, correct host)
	if !strings.Contains(out, `content="https://provincetown.harbor.app/og-image.png"`) {
		t.Fatalf("og:image not rebased to tenant origin: %s", out)
	}
	if strings.Contains(out, "www.harbormaster.boats") {
		t.Fatalf("default base host should have been replaced: %s", out)
	}
}
