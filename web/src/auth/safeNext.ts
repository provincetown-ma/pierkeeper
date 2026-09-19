// safeNext accepts only a same-app relative path (starts with a single "/"), guarding
// against open redirects and protocol-relative ("//evil.com") targets; anything else →
// home. Shared by Login and Register so a post-auth detour (e.g. ?next=/invoices/x)
// survives either door.
export function safeNext(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
}
