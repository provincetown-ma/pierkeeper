import { uploadForm, type UploadOptions } from "./uploadForm";
import { absoluteUrl } from "./appBase";
import { csrfToken_, signalUnauthorized } from "../auth/csrf";

export type PostFormResult =
  | { ok: true; body: unknown; status: number }
  | { ok: false; message: string; field?: string; status: number };

/**
 * postForm POSTs a multipart form to one of the hand-mounted routes (the openapi-fetch client
 * cannot model multipart). A refusal returns the server's message (convention #9).
 */
export async function postForm(path: string, fd: FormData, options?: UploadOptions): Promise<PostFormResult> {
  if (options) return uploadForm(path, fd, options);
  const failed: PostFormResult = {
    ok: false,
    message: "The upload did not go through. Check your connection and try again.",
    status: 0,
  };
  let res: Response;
  try {
    res = await fetch(absoluteUrl(path), {
      method: "POST",
      body: fd,
      credentials: "include",
      headers: { "X-CSRF-Token": await csrfToken_() },
    });
  } catch {
    return failed;
  }
  if (res.status === 401) signalUnauthorized(path);
  if (!res.ok) {
    let message = "The upload failed. Try again.";
    let field: string | undefined;
    try {
      const body = (await res.json()) as { message?: string; field?: string };
      if (body.message) message = body.message;
      if (typeof body.field === "string" && body.field.trim()) field = body.field;
    } catch {
      // a plain-text body keeps the generic line
    }
    return { ok: false, message, field, status: res.status };
  }
  if (res.status === 204) {
    return { ok: true, body: undefined, status: res.status };
  }
  try {
    return { ok: true, body: await res.json(), status: res.status };
  } catch {
    return failed;
  }
}
