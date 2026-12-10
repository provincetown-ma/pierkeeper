import { describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { InventoryNode, InventoryPhoto } from "@harbor/core";
import { server } from "../test/server";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { InventoryPhotoManager } from "./InventoryPhotoManager";
import { InventoryBrowser } from "./InventoryBrowser";

const GROUP_ID = "11111111-1111-1111-1111-111111111111";
const UNIT_ID = "22222222-2222-2222-2222-222222222222";
const PHOTO_1_ID = "aaaa1111-1111-1111-1111-111111111111";
const PHOTO_2_ID = "bbbb2222-2222-2222-2222-222222222222";

const PHOTO_1: InventoryPhoto = {
  id: PHOTO_1_ID,
  nodeId: GROUP_ID,
  scope: "group",
  caption: "North approach",
  contentType: "image/jpeg",
  width: 800,
  height: 600,
  createdAt: "2026-12-09T12:00:00Z",
};

const PHOTO_2: InventoryPhoto = {
  id: PHOTO_2_ID,
  nodeId: UNIT_ID,
  scope: "both",
  caption: "Slip 1 cleat",
  contentType: "image/jpeg",
  width: 640,
  height: 480,
  createdAt: "2026-12-09T12:05:00Z",
};

const GROUP_NODE: InventoryNode = {
  id: GROUP_ID,
  parentId: null,
  rootId: GROUP_ID,
  kind: "group",
  name: "North Pier",
  slug: "north-pier",
  code: "",
  position: 0,
  active: true,
  sharesLocation: false,
  capacity: 0,
  unlimited: false,
  heldCount: 0,
  traits: {},
  openCount: 1,
  totalCount: 1,
  photos: [PHOTO_1, PHOTO_2],
};

const UNIT_NODE: InventoryNode = {
  id: UNIT_ID,
  parentId: GROUP_ID,
  rootId: GROUP_ID,
  kind: "unit",
  name: "Slip 1",
  slug: "",
  code: "S-1",
  position: 0,
  active: true,
  sharesLocation: false,
  capacity: 1,
  unlimited: false,
  heldCount: 0,
  status: "open",
  traits: {},
  openCount: 1,
  totalCount: 1,
  photos: [PHOTO_2],
};

describe("InventoryPhotoManager", () => {
  test("uploads, edits scope/caption, deletes a photo, and never nests forms", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    let uploadedScope = "";
    let uploadedCaption = "";
    let patchedBody: Record<string, unknown> | undefined;
    let deletedId = "";

    const origFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/admin/inventory/nodes/") && url.endsWith("/photos") && init?.method === "POST") {
        const fd = init.body as FormData;
        uploadedScope = String(fd.get("scope") ?? "");
        uploadedCaption = String(fd.get("caption") ?? "");
        return new Response(JSON.stringify({ ...PHOTO_1, scope: uploadedScope, caption: uploadedCaption }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return origFetch(input, init);
    });

    server.use(
      http.patch("*/api/v1/admin/inventory/photos/:photoId", async ({ request }) => {
        patchedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...PHOTO_1, ...patchedBody });
      }),
      http.delete("*/api/v1/admin/inventory/photos/:photoId", ({ params }) => {
        deletedId = String(params.photoId);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    try {
      renderWithProviders(
        <form>
          <InventoryPhotoManager node={GROUP_NODE} brand="#0f4c81" onChanged={onChanged} />
        </form>,
      );

      expect(await screen.findByText("Photos (2)")).toBeInTheDocument();
      expect(document.querySelectorAll("form form").length).toBe(0);

      // Upload a photo with scope "both" and caption
      await user.selectOptions(screen.getByLabelText("New photo scope"), "both");
      await user.type(screen.getByLabelText("New photo caption"), "Harbor entrance");
      const file = new File([new Uint8Array([1, 2, 3])], "pier.jpg", { type: "image/jpeg" });
      await user.upload(screen.getByLabelText("Add photos"), file);

      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
      expect(uploadedScope).toBe("both");
      expect(uploadedCaption).toBe("Harbor entrance");
      expect(await screen.findByText("Photo added.")).toBeInTheDocument();

      // Update scope and caption on existing photo
      await user.selectOptions(screen.getByLabelText("Scope for photo North approach"), "unit");
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
      expect(patchedBody).toEqual({ scope: "unit" });

      const captionInput = screen.getByLabelText(`Caption for photo ${PHOTO_1_ID}`);
      await user.clear(captionInput);
      await user.type(captionInput, "Updated pier");
      await user.tab();
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(3));
      expect(patchedBody).toEqual({ caption: "Updated pier" });

      // Delete photo
      const removeButtons = screen.getAllByRole("button", { name: "Remove" });
      await user.click(removeButtons[0]);
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(4));
      expect(deletedId).toBe(PHOTO_1_ID);
      expect(await screen.findByText("Photo removed.")).toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("shows an error alert when upload or mutation fails", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();

    const origFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/admin/inventory/nodes/") && url.endsWith("/photos") && init?.method === "POST") {
        return new Response(JSON.stringify({ message: "Unsupported image format" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return origFetch(input, init);
    });

    server.use(
      http.patch("*/api/v1/admin/inventory/photos/:photoId", () =>
        HttpResponse.json({ message: "Update refused" }, { status: 400 }),
      ),
      http.delete("*/api/v1/admin/inventory/photos/:photoId", () =>
        HttpResponse.json({ message: "Delete refused" }, { status: 400 }),
      ),
    );

    try {
      renderWithProviders(
        <InventoryPhotoManager node={{ ...GROUP_NODE, photos: [PHOTO_1] }} brand="#0f4c81" onChanged={onChanged} />,
      );

      expect(await screen.findByText("Photos (1)")).toBeInTheDocument();
      const file = new File([new Uint8Array([1, 2, 3])], "bad.jpg", { type: "image/jpeg" });
      await user.upload(screen.getByLabelText("Add photos"), file);
      expect(await screen.findByRole("alert")).toHaveTextContent("Unsupported image format");

      await user.selectOptions(screen.getByLabelText("Scope for photo North approach"), "unit");
      expect(await screen.findByRole("alert")).toHaveTextContent("Update refused");

      await user.click(screen.getByRole("button", { name: "Remove" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Delete refused");
      expect(onChanged).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("views archived photos, restores one, and leaves zero nested forms", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn().mockResolvedValue(undefined);
    let archived: InventoryPhoto[] = [{ ...PHOTO_1, removedAt: "2026-12-10T10:00:00Z" }];
    const restoredCalls: string[] = [];

    server.use(
      http.get(`*/api/v1/admin/inventory/nodes/${GROUP_ID}/photos`, ({ request }) => {
        const isArchived = new URL(request.url).searchParams.get("archived") === "true";
        return HttpResponse.json(isArchived ? archived : []);
      }),
      http.post("*/api/v1/admin/inventory/photos/:photoId/restore", ({ params }) => {
        const id = String(params.photoId);
        restoredCalls.push(id);
        const restored = { ...PHOTO_1, removedAt: null };
        archived = archived.filter((p) => p.id !== id);
        return HttpResponse.json(restored);
      }),
    );

    renderWithProviders(
      <form>
        <InventoryPhotoManager node={{ ...GROUP_NODE, photos: [] }} brand="#0f4c81" onChanged={onChanged} />
      </form>,
    );

    await user.click(await screen.findByRole("tab", { name: "Archived" }));
    const img = await screen.findByRole("img", { name: "North approach" });
    expect(img.getAttribute("src")).toContain(`/admin/inventory/photos/${PHOTO_1_ID}/image?size=thumb&archived=true`);
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(restoredCalls).toEqual([PHOTO_1_ID]));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Photo restored.")).toBeInTheDocument();
    expect(await screen.findByText("No archived photos.")).toBeInTheDocument();
  });
});

describe("InventoryPhotoStrip in InventoryBrowser", () => {
  test("renders inline thumbnails and opens accessible lightbox with navigation", async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <InventoryBrowser
        nodes={[GROUP_NODE, UNIT_NODE]}
        traitDefs={[]}
        mode="public"
        brand="#0f4c81"
      />,
    );

    // Group level shows North Pier photos inline and Slip 1 row photo inline
    const thumb = await screen.findByRole("button", { name: "View photo: North approach" });
    await user.click(thumb);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveTextContent("North approach");
    expect(dialog).toHaveTextContent("Group");
    expect(dialog).toHaveTextContent("1 / 2");

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(dialog).toHaveTextContent("Slip 1 cleat");
    expect(dialog).toHaveTextContent("Group & unit");
    expect(dialog).toHaveTextContent("2 / 2");

    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(dialog).toHaveTextContent("1 / 2");

    await user.keyboard("{ArrowRight}");
    expect(dialog).toHaveTextContent("2 / 2");

    await user.keyboard("{ArrowLeft}");
    expect(dialog).toHaveTextContent("1 / 2");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Reopen and close via Close button
    await user.click(screen.getByRole("button", { name: "View photo: North approach" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close photo viewer" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Reopen and close via backdrop click
    await user.click(screen.getByRole("button", { name: "View photo: North approach" }));
    await user.click(await screen.findByRole("dialog"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
