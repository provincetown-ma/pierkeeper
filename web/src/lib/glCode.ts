// The town's rule: every active product or service has a real GL code. A GL code can back
// an active permit type only when its registry entry is active and is not the placeholder
// that migration 0061 made ("UNASSIGNED", in any case). The server enforces the same rule.
export const PLACEHOLDER_GL_CODE = "UNASSIGNED";

export function glCodeUsable(entry: { code: string; active: boolean } | null | undefined): boolean {
  if (!entry || !entry.active) return false;
  const code = entry.code.trim();
  return code !== "" && code.toUpperCase() !== PLACEHOLDER_GL_CODE;
}
