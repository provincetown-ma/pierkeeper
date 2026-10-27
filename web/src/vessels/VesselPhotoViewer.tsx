import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "../ui/Button";

// The photo manager supplies authorized content and actions. This dialog owns keyboard focus.
export function VesselPhotoViewer({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => { dialog.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, []);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3">
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={name} tabIndex={-1}
        className="max-h-[94vh] w-full max-w-4xl space-y-3 overflow-y-auto rounded-xl border bg-white p-4"
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
          if (event.key !== "Tab") return;
          const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href], textarea:not(:disabled), [tabindex="0"]') ?? []);
          const first = controls[0];
          const last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}>
        <div className="flex justify-end"><Button variant="secondary" size="sm" onClick={onClose}>Close</Button></div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
