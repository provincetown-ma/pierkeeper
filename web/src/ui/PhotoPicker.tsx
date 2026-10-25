import { useRef, useState, type ChangeEvent, type ReactNode } from "react";

const ACCEPT = "image/jpeg,image/png,image/webp";

/**
 * PhotoPicker draws a picture with an overlay camera button. One click opens the file picker
 * and hands the chosen file to `onFile`, which uploads it and says whether it worked. It knows
 * nothing about what the picture is of: the vessel profile photo and the person's profile
 * photo both wrap it (`vessels/ProfilePhotoPicker`, `people/PersonPhotoPicker`).
 */
export function PhotoPicker({
  picture,
  hasPhoto,
  size = "md",
  onFile,
}: {
  /** The current picture (a VesselAvatar, a PersonAvatar). */
  picture: ReactNode;
  /** Picks the button's label: "Add a profile photo" or "Change profile photo". */
  hasPhoto: boolean;
  size?: "sm" | "md" | "lg";
  onFile: (file: File) => Promise<boolean>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const label = hasPhoto ? "Change profile photo" : "Add a profile photo";

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await onFile(file);
    } finally {
      setBusy(false);
    }
  }

  const iconSize = size === "lg" ? "h-9 w-9" : size === "md" ? "h-7 w-7" : "h-5 w-5";
  return (
    <div className="relative inline-block shrink-0">
      {picture}
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={busy}
        onClick={() => input.current?.click()}
        className={`absolute bottom-0 right-0 ${iconSize} grid place-items-center rounded-full bg-white/90 text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-white disabled:opacity-60`}
      >
        {busy ? (
          <span className="text-[10px]">…</span>
        ) : (
          <svg viewBox="0 0 24 24" className="h-[60%] w-[60%]" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
        )}
      </button>
      <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => void pick(e)} aria-hidden="true" tabIndex={-1} />
    </div>
  );
}
