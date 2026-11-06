import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../test/server";
import * as auth from "../auth/csrf";
import { discardPhotoDraft, uploadPhotoDraft, type DraftUploadOptions } from "./uploadPhotoDraft";

class UploadXHR {
  static instances: UploadXHR[] = [];
  upload = { onprogress: null as null | ((event: { lengthComputable: boolean; loaded: number; total: number }) => void), onload: null as null | (() => void) };
  status = 201;
  responseText = JSON.stringify({ id: "draft", status: "ready", expiresAt: "2099-01-01" });
  withCredentials = false;
  timeout = 0;
  onload?: () => void;
  onabort?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onabort?.());
  constructor() { UploadXHR.instances.push(this); }
}
function start(mode: "admin" | "personal" = "personal", extra: Partial<DraftUploadOptions> = {}) {
  vi.stubGlobal("XMLHttpRequest", UploadXHR);
  vi.spyOn(auth, "csrfToken_").mockResolvedValue("csrf-test");
  const controller = new AbortController();
  const options = { signal: controller.signal, onProgress: vi.fn(), onProcessing: vi.fn(), ...extra };
  const promise = uploadPhotoDraft(mode, "vessel", "draft", new File(["image"], "boat.png", { type: "image/png" }), options);
  return { promise, controller, options };
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); UploadXHR.instances = []; });
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };

describe("private draft upload transport", () => {
  it.each(["personal", "admin"] as const)("uses authenticated CSRF multipart PUT and byte progress in %s context", async (mode) => {
    const { promise, options } = start(mode);
    await tick();
    const xhr = UploadXHR.instances[0];
    expect(xhr.open).toHaveBeenCalledWith("PUT", `${window.location.origin}/provincetown/api/v1/${mode === "admin" ? "admin/" : ""}vessels/vessel/photo-drafts/draft`);
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.setRequestHeader).toHaveBeenCalledWith("X-CSRF-Token", "csrf-test");
    expect(xhr.send.mock.calls[0][0]).toBeInstanceOf(FormData);
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 20, total: 80 });
    expect(options.onProgress).toHaveBeenLastCalledWith({ loaded: 20, total: 80 });
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 20, total: 0 });
    expect(options.onProgress).toHaveBeenLastCalledWith(undefined);
    xhr.upload.onload?.();
    expect(options.onProcessing).toHaveBeenCalledOnce();
    xhr.onload?.();
    expect(await promise).toMatchObject({ ok: true, draft: { id: "draft" } });
  });
  it("aborts once and ignores a late success response", async () => {
    const { promise, controller, options } = start(); await tick();
    const xhr = UploadXHR.instances[0];
    controller.abort(); xhr.onload?.();
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 80, total: 80 });
    xhr.upload.onload?.();
    expect(options.onProgress).not.toHaveBeenCalled();
    expect(options.onProcessing).not.toHaveBeenCalled();
    expect(await promise).toMatchObject({ ok: false, aborted: true });
    expect(xhr.abort).toHaveBeenCalledOnce();
  });
  it("never starts an already-cancelled selection", async () => {
    const controller = new AbortController(); controller.abort();
    expect(await start("personal", { signal: controller.signal }).promise).toMatchObject({ aborted: true });
    expect(UploadXHR.instances).toHaveLength(0);
  });
  it.each(["onerror", "ontimeout"] as const)("reports %s without losing the file", async (event) => {
    const { promise } = start(); await tick(); UploadXHR.instances[0][event]?.();
    expect(await promise).toMatchObject({ ok: false, status: 0 });
  });
  it.each([[503, '{"message":"Storage unavailable"}', "Storage unavailable"], [410, "", "The photo could not be uploaded. Try again."], [201, '{"id":"wrong","status":"ready"}', "The photo could not be uploaded. Try again."]])("validates server response %s", async (status, body, message) => {
    const { promise } = start(); await tick(); const xhr = UploadXHR.instances[0];
    xhr.status = Number(status); xhr.responseText = String(body); xhr.onload?.();
    expect(await promise).toMatchObject({ ok: false, message });
  });
  it("checks and reuses a ready draft after a lost response", async () => {
    server.use(http.get("*/api/v1/admin/vessels/vessel/photo-drafts/draft", () => HttpResponse.json({ id: "draft", status: "ready", expiresAt: "2099-01-01" })));
    expect(await start("admin", { retry: true }).promise).toMatchObject({ ok: true });
    expect(UploadXHR.instances).toHaveLength(0);
  });
  it("reports expiry so retry can reserve a fresh id", async () => {
    server.use(http.get("*/api/v1/vessels/vessel/photo-drafts/draft", () => new HttpResponse(null, { status: 410 })));
    expect(await start("personal", { retry: true }).promise).toMatchObject({ ok: false, expired: true });
    expect(UploadXHR.instances).toHaveLength(0);
  });
  it("retries a missing reservation using the same immutable identity", async () => {
    server.use(http.get("*/api/v1/vessels/vessel/photo-drafts/draft", () => new HttpResponse(null, { status: 404 })));
    const { promise } = start("personal", { retry: true });
    await vi.waitFor(() => expect(UploadXHR.instances).toHaveLength(1));
    UploadXHR.instances[0].onload?.();
    expect(await promise).toMatchObject({ ok: true });
  });
  it("does not upload when checking a retry fails", async () => {
    server.use(http.get("*/api/v1/vessels/vessel/photo-drafts/draft", () => HttpResponse.json({ message: "Unavailable" }, { status: 503 })));
    expect(await start("personal", { retry: true }).promise).toMatchObject({ ok: false, status: 503 });
    expect(UploadXHR.instances).toHaveLength(0);
  });
  it.each(["personal", "admin"] as const)("discards only the scoped private draft in %s context", async (mode) => {
    let deleted = false;
    server.use(http.delete(`*/api/v1/${mode === "admin" ? "admin/" : ""}vessels/vessel/photo-drafts/draft`, () => { deleted = true; return new HttpResponse(null, { status: 204 }); }));
    await discardPhotoDraft(mode, "vessel", "draft"); expect(deleted).toBe(true);
  });
});

it("marks known bytes complete at the actual upload-end event while server processing continues", async () => {
  const { promise, options } = start(); await tick();
  const xhr = UploadXHR.instances[0];
  xhr.upload.onprogress?.({ lengthComputable: true, loaded: 20, total: 100 });
  xhr.upload.onload?.();
  expect(options.onProgress).toHaveBeenLastCalledWith({ loaded: 100, total: 100 });
  expect(options.onProcessing).toHaveBeenCalledOnce();
  xhr.onload?.();
  expect(await promise).toMatchObject({ ok: true });
});
