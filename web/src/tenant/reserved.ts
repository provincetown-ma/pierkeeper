// The first path segments a town's slug may never use. The server owns the same list in
// backend/internal/tenancy/reserved.go; reserved.test.ts keeps the two equal.
export const RESERVED = new Set<string>([
  "api", "assets", "fonts", "oidc", "og-image.png", "tiles",
  "login", "register", "set-password", "mfa-reset", "reset", "verify-email", "verify-email-change",
  "admin", "console", "account", "applications", "permits", "invoices", "checkout",
  "available", "apply", "inventory", "waitlists",
  "municipalities", "platform", "compliance",
  "www", "staging", "app", "harbor", "harbormaster", "harbors", "towns", "chart", "about",
  "help", "docs", "static", "new", "t", "product", "people", "insurance", "vessels",
  "messages", "payments", "accounting", "issue", "sell", "activity", "setup",
  "inventory-records", "explore", "unsubscribe",
]);
