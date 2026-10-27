import type { ReactNode } from "react";
import { Button } from "../ui/Button";

// API adapters own drafts, uploads and sends. This control never adds a nested form.
export function MessageComposer({
  recipient, about, body, onBodyChange, onSend, sendLabel = "Send", sending = false,
  disabled = false, disabledReason, groupLabel = "Write a message", bodyLabel = "Message",
  bodyId, placeholder, rows = 3, maxLength = 5000, emphasize = false,
  askReply, attachments, channels, note, error, showSend = true, children,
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
  askReply?: { checked: boolean; onChange: (value: boolean) => void; label?: string };
  attachments?: ReactNode;
  channels?: ReactNode;
  note?: ReactNode;
  error?: ReactNode;
  showSend?: boolean;
  children?: ReactNode;
}) {
  if (disabledReason) return <p className="rounded-lg border bg-slate-100 p-4 text-sm text-slate-700">{disabledReason}</p>;
  return (
    <div role="group" aria-label={groupLabel} className="min-w-0 space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      {(recipient || about) && <p className="text-sm text-slate-700">{recipient && <>To: {recipient}</>}{recipient && about && " · "}{about && <>About: {about}</>}</p>}
      {children}
      <label className="block">
        <span className="text-sm font-medium text-slate-700">{bodyLabel}</span>
        <textarea
          id={bodyId} aria-label={bodyLabel} rows={rows} maxLength={maxLength} value={body}
          onChange={(e) => onBodyChange(e.target.value)} placeholder={placeholder} autoFocus={emphasize}
          disabled={sending} aria-invalid={!!error || undefined}
          className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${emphasize ? "border-amber-400 ring-1 ring-amber-200" : "border-slate-300"}`}
        />
      </label>
      {attachments}
      {askReply && <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={askReply.checked} onChange={(e) => askReply.onChange(e.target.checked)} disabled={sending} />
        {askReply.label || "Ask for a reply"}
      </label>}
      {channels}
      {note && <div className="text-xs text-slate-500">{note}</div>}
      {error && <div role="alert" className="text-sm text-red-600">{error}</div>}
      {showSend && <Button type="button" onClick={onSend} disabled={disabled || sending} className="disabled:opacity-50">{sending ? "Sending…" : sendLabel}</Button>}
    </div>
  );
}
