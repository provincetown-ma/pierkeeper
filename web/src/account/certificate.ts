import type { components } from "@harbor/core";
import { apiPath } from "../lib/appBase";
import { postForm } from "../lib/postForm";

export type InsuranceExtraction = components["schemas"]["InsuranceExtraction"];
export type ReadResult = { ok: true; result: InsuranceExtraction } | { ok: false; message: string };

// The file kinds the reader takes. HEIC is not among them on purpose: with this accept list
// Safari on an iPhone converts a HEIC photo to JPEG.
export const CERTIFICATE_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

/** readCertificate sends the file to POST /insurance-policies/extract and returns the draft. */
export async function readCertificate(file: File): Promise<ReadResult> {
  const fd = new FormData();
  fd.append("file", file);
  const r = await postForm(apiPath("/insurance-policies/extract"), fd);
  return r.ok ? { ok: true, result: r.body as InsuranceExtraction } : { ok: false, message: r.message };
}
