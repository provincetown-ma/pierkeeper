// Phone numbers. The server decides what is valid (convention 6; backend/internal/phone). These
// rules match it so a form can hint early. A number is stored as E.164, for example +15085550142.

export const PHONE_ERROR = "Enter a 10-digit phone number, for example 508-555-0142.";

/** Returns the E.164 number, or null when the text is not a phone number. */
export function normalizePhone(input: string): string | null {
  const t = input.trim().replace(/[\s.\-()]/g, "");
  if (t === "") return null;
  if (t.startsWith("+")) return /^\+[1-9][0-9]{7,14}$/.test(t) ? t : null;
  if (!/^[0-9]+$/.test(t)) return null;
  const national = t.length === 11 && t[0] === "1" ? t.slice(1) : t;
  return /^[2-9][0-9]{2}[2-9][0-9]{6}$/.test(national) ? `+1${national}` : null;
}

/** Shows a stored number to a person. A US or Canadian number reads (508) 555-0142. */
export function formatPhone(stored: string | null | undefined): string {
  if (!stored) return "";
  if (/^\+1[0-9]{10}$/.test(stored)) {
    return `(${stored.slice(2, 5)}) ${stored.slice(5, 8)}-${stored.slice(8)}`;
  }
  return stored;
}
