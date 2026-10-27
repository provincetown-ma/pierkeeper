import { act } from "@testing-library/react";
import { vi } from "vitest";
import * as transport from "../lib/uploadForm";

export function controlledPhotoUploads() {
  const calls: { path: string; form: FormData; options: transport.UploadOptions; resolve: (result: transport.FormUploadResult) => void }[] = [];
  vi.spyOn(transport, "uploadForm").mockImplementation((path, form, options = {}) => new Promise((resolve) => { calls.push({ path, form, options, resolve }); }));
  return { calls,
    progress: (index: number, loaded: number, total: number) => act(() => calls[index].options.onProgress?.({ loaded, total })),
    processing: (index: number) => act(() => calls[index].options.onProcessing?.()),
    complete: async (index: number, body: unknown) => { await act(async () => calls[index].resolve({ ok: true, status: 201, body })); },
    fail: async (index: number, message: string) => { await act(async () => calls[index].resolve({ ok: false, status: 503, message })); },
  };
}
