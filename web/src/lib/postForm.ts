import { csrfToken_, signalUnauthorized } from "../auth/csrf";

export type PostFormResult = { ok: true; body: unknown; status: number } | { ok: false; message: string; status: number };

/**
 * postForm POSTs a multipart form to one of the hand-mounted routes (the openapi-fetch client
 * cannot model multipart). A refusal returns the server's message (convention #9).
 */
export async function postForm(path: string, fd: FormData): Promise<PostFormResult> {
  const res = await fetch(`${window.location.origin}${path}`, {
    method: "POST",
    body: fd,
    credentials: "include",
    headers: { "X-CSRF-Token": await csrfToken_() },
  });
  if (res.status === 401) signalUnauthorized(path);
  if (!res.ok) {
    let message = "The upload failed. Try again.";
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // a plain-text body keeps the generic line
    }
    return { ok: false, message, status: res.status };
  }
  return { ok: true, body: await res.json(), status: res.status };
}
