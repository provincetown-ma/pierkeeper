import type { ReactNode, Ref } from "react";
import { Button } from "../ui/Button";

// API adapters own drafts, uploads and sends. This control never adds a nested form.
export function MessageComposer({
  recipient, about, body, onBodyChange, onSend, sendLabel = "Send", sending = false,
  disabled = false, disabledReason, groupLabel = "Write a message", bodyLabel = "Message",
  bodyId, placeholder, rows = 3, maxLength = 5000, emphasize = false, tideline = false,
  textareaRef, askReply, attachments, channels, note, error, showSend = true, children,
}: {
  recipient?: string;
  about?: string;
  body: string;
  onBodyChange: (body: string) => void;
  onSend?: () => void;
  sendLabel?: string;
  sending?: boolean;
  disabled?: boolean;
  disabledReason?: string | null;
  groupLabel?: string;
  bodyLabel?: string;
  bodyId?: string;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  emphasize?: boolean;
  tideline?: boolean;
  textareaRef?: Ref<HTMLTextAreaElement>;
  askReply?: { checked: boolean; onChange: (value: boolean) => void; label?: string };
  attachments?: ReactNode;
  channels?: ReactNode;
  note?: ReactNode;
  error?: ReactNode;
  showSend?: boolean;
  children?: ReactNode;
}) {
  if (disabledReason) {
    if (tideline) {
      return (
        <div role="note" className="rounded-xl border border-tideline-line bg-tideline-paper p-4">
          <p className="rounded-lg border border-tideline-line bg-tideline-fog px-3.5 py-2.5 text-xs text-tideline-slate">
            {disabledReason}
          </p>
        </div>
      );
    }
    return <p className="rounded-lg border bg-slate-100 p-4 text-sm text-slate-700">{disabledReason}</p>;
  }
  return (
    <div
      role="group"
      aria-label={groupLabel}
      className={
        tideline
          ? "min-w-0 space-y-3 rounded-xl border border-tideline-line bg-tideline-paper p-4"
          : "min-w-0 space-y-3 rounded-lg border border-slate-200 bg-white p-4"
      }
    >
      {(recipient || about) && (
        <p className={tideline ? "text-xs text-tideline-slate" : "text-sm text-slate-700"}>
          {recipient && <>To: {recipient}</>}
          {recipient && about && " · "}
          {about && <>About: {about}</>}
        </p>
      )}
      {children}
      <label className="block">
        <span className={tideline ? "text-xs font-medium text-tideline-slate" : "text-sm font-medium text-slate-700"}>
          {bodyLabel}
        </span>
        <textarea
          ref={textareaRef}
          id={bodyId}
          aria-label={bodyLabel}
          rows={rows}
          maxLength={maxLength}
          value={body}
          onChange={(e) => onBodyChange(e.target.value)}
          placeholder={placeholder}
          autoFocus={emphasize}
          disabled={sending}
          aria-invalid={!!error || undefined}
          className={
            tideline
              ? `mt-1 w-full rounded-xl border bg-tideline-paper px-3 py-2.5 text-sm text-tideline-abyss placeholder:text-tideline-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta ${
                  error || emphasize ? "border-tideline-magenta" : "border-tideline-line"
                }`
              : `mt-1 w-full rounded-lg border px-3 py-2 text-sm ${emphasize ? "border-amber-400 ring-1 ring-amber-200" : "border-slate-300"}`
          }
        />
      </label>
      {attachments}
      {askReply && (
        <label className={tideline ? "flex items-center gap-2 text-xs text-tideline-slate" : "flex items-center gap-2 text-sm text-slate-700"}>
          <input type="checkbox" checked={askReply.checked} onChange={(e) => askReply.onChange(e.target.checked)} disabled={sending} />
          {askReply.label || "Ask for a reply"}
        </label>
      )}
      {channels}
      {note && <div className={tideline ? "text-xs text-tideline-muted" : "text-xs text-slate-500"}>{note}</div>}
      {error && (
        <div
          role="alert"
          className={
            tideline
              ? "rounded-lg border border-tideline-magenta/30 bg-tideline-magenta/5 px-3 py-2 text-xs text-tideline-magenta-hover"
              : "text-sm text-red-600"
          }
        >
          {error}
        </div>
      )}
      {showSend &&
        (tideline ? (
          <button
            type="button"
            onClick={onSend}
            disabled={disabled || sending}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-tideline-magenta px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50 sm:min-h-10 motion-reduce:transition-none"
          >
            {sending ? "Sending…" : sendLabel}
          </button>
        ) : (
          <Button type="button" onClick={onSend} disabled={disabled || sending} className="disabled:opacity-50">
            {sending ? "Sending…" : sendLabel}
          </Button>
        ))}
    </div>
  );
}
