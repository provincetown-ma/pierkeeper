import { useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { apiPath } from "../lib/appBase";
import { postForm } from "../lib/postForm";
import { FieldError } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { tidelineSecondaryButtonClass, type TrackerItem } from "./shared";

// The files of a tracker item and of its comments (#304, #314): the "Add file" control of the forms,
// the upload, and the list of files. The server checks the real type and the size of each file.

export type TrackerAttachment = components["schemas"]["TrackerAttachment"];

/** The types and the size that the server accepts. The page checks them first, to say so early. */
export const FILE_ACCEPT = "application/pdf,image/png,image/jpeg,text/plain,.pdf,.png,.jpg,.jpeg,.txt,.log";
export const FILE_MAX_BYTES = 25 * 1024 * 1024;
const FILE_TYPES = /\.(pdf|png|jpe?g|txt|log)$/i;

/** The size of a file in words. */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The problem with a chosen file, or undefined when the page can send it. */
export function fileProblem(f: File): string | undefined {
  if (f.size === 0) return `${f.name} is empty.`;
  if (f.size > FILE_MAX_BYTES) return `${f.name} is larger than 25 MB.`;
  if (!FILE_TYPES.test(f.name) && !/^(application\/pdf|image\/(png|jpeg)|text\/plain)$/.test(f.type)) {
    return `${f.name} is not a PDF, a PNG or JPEG image, or a text file.`;
  }
  return undefined;
}

/**
 * The "Add file" control: it adds files to the list of the form, and the form sends them after
 * its own save. A super user can add more than one file, and remove one before the save.
 */
export function FilePicker({ files, onChange, label = "Add file" }: { files: File[]; onChange: (files: File[]) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();

  function pick(list: FileList | null) {
    const chosen = Array.from(list ?? []);
    if (input.current) input.current.value = "";
    const problems = chosen.map(fileProblem).filter((p): p is string => !!p);
    setError(problems.length ? problems.join(" ") : undefined);
    const ok = chosen.filter((f) => !fileProblem(f));
    if (ok.length) onChange([...files, ...ok]);
  }

  return (
    <div className="mb-4">
      {files.length > 0 && (
        <ul aria-label="Files to attach" className="mb-2 divide-y divide-tideline-line rounded-lg border border-tideline-line bg-tideline-paper text-sm">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="min-w-0 truncate text-tideline-abyss">
                {f.name} <span className="tideline-tabular text-xs text-tideline-muted">· {fileSize(f.size)}</span>
              </span>
              <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => onChange(files.filter((_, j) => j !== i))}>
                Remove <span className="sr-only">{f.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" multiple accept={FILE_ACCEPT} className="sr-only" tabIndex={-1} aria-label={label}
        onChange={(e) => pick(e.target.files)} />
      <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => input.current?.click()}>{label}</Button>
      <span className="ml-2 text-xs text-tideline-muted">PDF, PNG, JPEG or text, at most 25 MB each.</span>
      <FieldError msg={error} />
    </div>
  );
}

/**
 * uploadFiles sends the files one at a time, so each file has the full 25 MB. It gives the item
 * after the last file that the server kept, and one message for each file that it refused.
 */
export async function uploadFiles(number: number, files: File[], commentId?: string): Promise<{ item?: TrackerItem; errors: string[] }> {
  let item: TrackerItem | undefined;
  const errors: string[] = [];
  for (const f of files) {
    const fd = new FormData();
    fd.append("file", f, f.name);
    if (commentId) fd.append("commentId", commentId);
    const res = await postForm(apiPath(`/admin/tracker/items/${number}/attachments`), fd);
    if (res.ok) item = res.body as TrackerItem;
    else errors.push(`${f.name}: ${res.status === 413 ? "The file is larger than 25 MB." : res.message}`);
  }
  return { item, errors };
}

const fileURL = (number: number, id: string) => apiPath(`/admin/tracker/items/${number}/attachments/${id}/file`);

/**
 * The files of an item or of one comment. An image shows as a small picture that opens full
 * size; another file shows as a link. Each file has "Remove".
 */
export function AttachmentList({ number, files, onChanged }: { number: number; files: TrackerAttachment[]; onChanged: (it: TrackerItem) => void }) {
  const flash = useFlash();
  if (files.length === 0) return null;

  async function remove(f: TrackerAttachment) {
    await apiCall(() => api.DELETE("/admin/tracker/items/{number}/attachments/{attachmentId}", { params: { path: { number, attachmentId: f.id } } }), {
      flash,
      success: `${f.filename} removed.`,
      onSuccess: (next) => next && onChanged(next),
    });
  }

  return (
    <ul aria-label="Files" className="mt-2 flex flex-wrap gap-2">
      {files.map((f) => (
        <li key={f.id} className="flex items-center gap-2 rounded-lg border border-tideline-line bg-tideline-paper px-2 py-1.5 text-sm">
          <a href={fileURL(number, f.id)} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2 text-tideline-abyss underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta">
            {f.contentType.startsWith("image/") && (
              <img src={fileURL(number, f.id)} alt={f.filename} loading="lazy" className="h-16 w-16 rounded object-cover" />
            )}
            <span className="max-w-48 truncate">{f.filename}</span>
          </a>
          <span className="tideline-tabular text-xs text-tideline-muted">{fileSize(f.sizeBytes)}</span>
          <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => void remove(f)}>Remove <span className="sr-only">{f.filename}</span></Button>
        </li>
      ))}
    </ul>
  );
}
