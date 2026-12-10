package tenancy

// Reserved lists every first path segment a municipality's slug may not use: the root pages,
// the server's own paths, and names kept for later. web/src/tenant/reserved.ts holds the same
// list for the browser; reserved_test.go and web/src/tenant/reserved.test.ts keep them equal.
var Reserved = []string{
	// the server
	"api", "assets", "fonts", "oidc", "og-image.png", "tiles",
	// sign-in, at the root only
	"login", "register", "set-password", "mfa-reset", "reset", "verify-email", "verify-email-change",
	// the pages of a town and of the root
	"admin", "console", "account", "applications", "permits", "invoices", "checkout",
	"available", "apply", "inventory", "waitlists",
	"municipalities", "platform", "compliance",
	// kept for later pages and for safety
	"www", "staging", "app", "harbor", "harbormaster", "harbors", "towns", "chart", "about",
	"help", "docs", "static", "new", "t", "product", "people", "insurance", "vessels",
	"messages", "payments", "accounting", "issue", "sell", "activity", "setup",
	"inventory-records", "explore", "unsubscribe",
}

var reserved = func() map[string]struct{} {
	m := make(map[string]struct{}, len(Reserved))
	for _, s := range Reserved {
		m[s] = struct{}{}
	}
	return m
}()

// IsReserved reports whether a first path segment belongs to the platform, not to a town.
func IsReserved(segment string) bool {
	_, ok := reserved[segment]
	return ok
}
