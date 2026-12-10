import type { KeyboardEvent, ReactNode } from "react";
import { Dialog } from "./Dialog";

export interface PhotoViewerProps {
  name: string;
  onClose: () => void;
  busy?: boolean;
  src?: string;
  alt?: string;
  meta?: ReactNode;
  onPrevious?: () => void;
  onNext?: () => void;
  hasPrevious?: boolean;
  hasNext?: boolean;
  children?: ReactNode;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/** Shared Tideline photo viewer dialog with keyboard focus containment and optional navigation. */
export function PhotoViewer({
  name,
  onClose,
  busy = false,
  src,
  alt,
  meta,
  onPrevious,
  onNext,
  hasPrevious = Boolean(onPrevious),
  hasNext = Boolean(onNext),
  children,
}: PhotoViewerProps) {
  const showNav = Boolean(onPrevious || onNext);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (busy || isEditableElement(event.target)) return;
    if (event.key === "ArrowLeft" && onPrevious && hasPrevious) {
      event.preventDefault();
      onPrevious();
    } else if (event.key === "ArrowRight" && onNext && hasNext) {
      event.preventDefault();
      onNext();
    }
  }

  return (
    <Dialog name={name} wide busy={busy} onClose={onClose} onKeyDown={handleKeyDown}>
      <div className="tideline-type space-y-4">
        {src && (
          <img
            src={src}
            alt={alt ?? name}
            className="max-h-[70vh] w-full rounded-lg border border-tideline-line bg-tideline-fog object-contain"
          />
        )}
        {showNav && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={!hasPrevious || !onPrevious}
              onClick={onPrevious}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3.5 py-2 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-40 motion-reduce:transition-none"
            >
              ← Previous
            </button>
            <button
              type="button"
              disabled={!hasNext || !onNext}
              onClick={onNext}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3.5 py-2 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-40 motion-reduce:transition-none"
            >
              Next →
            </button>
          </div>
        )}
        {meta && <div className="text-xs text-tideline-slate">{meta}</div>}
        {children}
      </div>
    </Dialog>
  );
}
