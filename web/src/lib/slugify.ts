// Mirrors the Go slugifier: lowercase, collapse non-alphanumeric runs to a single
// hyphen, and trim leading/trailing hyphens. An empty result is fine here — the
// server derives the slug from the name when the field is blank.
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
