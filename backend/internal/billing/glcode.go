package billing

import "strings"

// PlaceholderGLCode is the registry entry that migration 0061 made for permit types that
// had no GL code. It is not a real accounting code.
const PlaceholderGLCode = "UNASSIGNED"

// GLCodeUsable is true when a GL code may back an active product or service: the registry
// entry is active, and it is not the 0061 placeholder (in any case). The town's rule is
// that every active product or service has a real GL code.
func GLCodeUsable(code string, active bool) bool {
	c := strings.TrimSpace(code)
	return active && c != "" && !strings.EqualFold(c, PlaceholderGLCode)
}
