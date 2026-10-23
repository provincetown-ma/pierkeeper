import { useRef, useState } from "react";
import { Button } from "../ui/Button";
import { CERTIFICATE_ACCEPT, readCertificate, type InsuranceExtraction } from "./certificate";

/**
 * CertificatePicker is the "Fill from your insurance certificate" block at the top of the
 * policy form. It uploads the file, then hands the draft to the form. It shows the server's
 * refusal (a limit, a bad type) under the button. Nothing is saved here.
 */
export function CertificatePicker({
  onDraft,
  attached,
  onDetach,
}: {
  onDraft: (file: File, draft: InsuranceExtraction) => void;
  /** The certificate on the policy right now, when there is one. */
  attached?: { name: string; url?: string } | null;
  onDetach?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function pick(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const r = await readCertificate(file);
      if (!r.ok) {
        setMessage(r.message);
        return;
      }
      onDraft(file, r.result);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept={CERTIFICATE_ACCEPT}
          className="sr-only"
          aria-label="Choose your insurance certificate"
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button type="button" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Reading…" : attached ? "Replace certificate" : "Fill from your insurance certificate"}
        </Button>
        <span className="text-xs text-slate-500">Choose a PDF or a photo of the card. We read it and fill the form. Check the form, then save.</span>
      </div>
      {attached && (
        <div className="mt-2 flex items-center gap-2 text-sm text-slate-700">
          <span>Certificate:</span>
          {attached.url ? (
            <a className="underline" href={attached.url} target="_blank" rel="noreferrer">
              {attached.name}
            </a>
          ) : (
            <span>{attached.name}</span>
          )}
          {onDetach && (
            <button type="button" className="text-slate-500 hover:text-slate-800" aria-label="Remove the certificate from this policy" onClick={onDetach}>
              ✕
            </button>
          )}
        </div>
      )}
      {message && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {message}
        </p>
      )}
    </div>
  );
}
