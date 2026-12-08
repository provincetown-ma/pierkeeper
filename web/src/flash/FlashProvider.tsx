import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export type FlashKind = "error" | "success" | "info";
export type Flash = { id: number; kind: FlashKind; text: string };

type FlashApi = {
  error(text: string): void;
  success(text: string): void;
  info(text: string): void;
  dismiss(id: number): void;
};

const Ctx = createContext<FlashApi | null>(null);

// Reuse the Notice palette (web/src/auth/ui.tsx).
function paletteFor(kind: FlashKind): string {
  return kind === "error"
    ? "bg-red-50 text-red-700"
    : kind === "success"
      ? "bg-green-50 text-green-700"
      : "bg-slate-100 text-slate-600";
}

export function useFlash(): FlashApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useFlash must be used within <FlashProvider>");
  return v;
}

export function FlashProvider({ children }: { children: ReactNode }) {
  const [flashes, setFlashes] = useState<Flash[]>([]);
  const nextId = useRef(0);
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});

  const dismiss = useCallback((id: number) => {
    setFlashes((prev) => prev.filter((f) => f.id !== id));
    const t = timers.current[id];
    if (t !== undefined) {
      clearTimeout(t);
      delete timers.current[id];
    }
  }, []);

  const push = useCallback(
    (kind: FlashKind, text: string) => {
      // Side effects (id, timer) live OUTSIDE the state updater so React StrictMode's
      // double-invoked updater can't leak a second timer / skip an id.
      const id = ++nextId.current;
      // Success/info auto-dismiss after ~4s; errors persist until dismissed.
      if (kind !== "error") {
        timers.current[id] = setTimeout(() => dismiss(id), 4000);
      }
      setFlashes((prev) => {
        // Cheap de-dupe: skip if the most recent flash is identical.
        const last = prev[prev.length - 1];
        if (last && last.kind === kind && last.text === text) {
          if (timers.current[id]) {
            clearTimeout(timers.current[id]);
            delete timers.current[id];
          }
          return prev;
        }
        return [...prev, { id, kind, text }];
      });
    },
    [dismiss],
  );

  const error = useCallback((text: string) => push("error", text), [push]);
  const success = useCallback((text: string) => push("success", text), [push]);
  const info = useCallback((text: string) => push("info", text), [push]);

  // Clear any pending timers on unmount.
  useEffect(() => {
    const t = timers.current;
    return () => {
      for (const id of Object.keys(t)) clearTimeout(t[Number(id)]);
    };
  }, []);

  const value = useMemo<FlashApi>(
    () => ({ error, success, info, dismiss }),
    [error, success, info, dismiss],
  );

  return (
    <Ctx value={value}>
      {children}
      <FlashViewport flashes={flashes} onDismiss={dismiss} />
    </Ctx>
  );
}

function FlashViewport({
  flashes,
  onDismiss,
}: {
  flashes: Flash[];
  onDismiss: (id: number) => void;
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="fixed top-[calc(var(--env-banner-h,0px)+1rem)] left-1/2 -translate-x-1/2 z-100 flex flex-col gap-2 w-[min(92vw,28rem)]"
    >
      {flashes.map((f) => (
        <div
          key={f.id}
          onClick={() => onDismiss(f.id)}
          className={`${paletteFor(
            f.kind,
          )} shadow-lg border rounded-lg px-3 py-2 text-sm flex items-start justify-between gap-3 cursor-pointer motion-reduce:transition-none`}
        >
          <span>{f.text}</span>
          <button
            type="button"
            aria-label="Dismiss"
            className="shrink-0 leading-none opacity-60 hover:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss(f.id);
            }}
          >
            ×
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
