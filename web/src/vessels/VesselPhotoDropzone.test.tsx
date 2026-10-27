import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, createEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import VesselPage from "./VesselPage";
import { renderWithProviders, screen, within, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const photo = (name = "photo.jpg") => new File(["photo"], name, { type: "image/jpeg" });
const transfer = (files: File[] = []) => ({ files, types: ["Files"], dropEffect: "none" });

beforeEach(() => {
  server.use(
    http.get("*/api/v1/vessels/v1", () => HttpResponse.json({ id: "v1", vesselTypeId: "vt-kayak", typeName: "Kayak", name: "Drop vessel", lengthFt: 12, commercial: false, insurancePolicyId: null, fieldValues: {}, heroPhotoId: null })),
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([{ id: "vt-kayak", name: "Kayak", slug: "kayak", insuranceShow: "never", insuranceRequired: "optional", fields: [] }])),
    http.get("*/api/v1/vessels/v1/photos", () => HttpResponse.json([])),
    http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
  );
});

async function openModal() {
  const view = renderWithProviders(<VesselPage mode="personal" />, { route: "/account/vessels/v1", path: "/account/vessels/:id" });
  await view.user.click(await screen.findByRole("button", { name: "Add photos" }));
  return { ...view, dialog: screen.getByRole("dialog", { name: "Add photos" }), zone: screen.getByRole("region", { name: "Drop photos here" }) };
}

describe("Owner photo drop target", () => {
  it("shows guidance and remains keyboard-accessible through the native picker", async () => {
    const { user, dialog } = await openModal();
    expect(within(dialog).getByText("Drop photos here")).toBeInTheDocument();
    expect(within(dialog).getByText(/JPEG, PNG or WebP/)).toHaveTextContent("Up to 20 MB each.");
    const input = within(dialog).getByLabelText("Choose photos to upload");
    const open = vi.spyOn(input, "click");
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Choose photos" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(open).toHaveBeenCalledOnce();
    const files = [photo(), new File(["png"], "other.png", { type: "image/png" })];
    await user.upload(input, files);
    const selected = within(dialog).getByRole("list", { name: "Selected photos" });
    expect(within(selected).getAllByRole("listitem")).toHaveLength(2);
    expect(within(selected).getByText("other.png")).toBeInTheDocument();
    expect(input).toHaveValue("");
  });

  it("accepts multiple photos, highlights the target and stays highlighted over child controls", async () => {
    const { dialog, zone } = await openModal();
    const data = transfer([photo(), photo("second.jpg")]);
    fireEvent.dragEnter(zone, { dataTransfer: data });
    expect(within(dialog).getByText("Release to add photos")).toBeInTheDocument();
    const child = within(dialog).getByRole("button", { name: "Choose photos" });
    fireEvent.dragEnter(child, { dataTransfer: data });
    fireEvent.dragLeave(child, { dataTransfer: data });
    expect(within(dialog).getByText("Release to add photos")).toBeInTheDocument();
    const over = createEvent.dragOver(zone, { dataTransfer: data });
    fireEvent(zone, over);
    expect(over.defaultPrevented).toBe(true);
    expect(data.dropEffect).toBe("copy");
    const drop = createEvent.drop(zone, { dataTransfer: data });
    fireEvent(zone, drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(within(dialog).getByRole("list", { name: "Selected photos" }).children).toHaveLength(2);
    expect(within(dialog).getByText("Drop photos here")).toBeInTheDocument();
    fireEvent.dragEnter(zone, { dataTransfer: data });
    fireEvent.dragLeave(zone, { dataTransfer: data });
    expect(within(dialog).getByText("Drop photos here")).toBeInTheDocument();
  });

  it("rejects unsupported, oversized and empty files while retaining the existing selection", async () => {
    const { dialog, zone } = await openModal();
    fireEvent.drop(zone, { dataTransfer: transfer([photo("keep.jpg")]) });
    const invalid = new File(["pdf"], "paper.pdf", { type: "application/pdf" });
    fireEvent.drop(zone, { dataTransfer: transfer([photo(), invalid]) });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("paper.pdf: use a JPEG, PNG or WebP photo.");
    expect(within(dialog).getByText("keep.jpg")).toBeInTheDocument();
    const huge = photo("huge.jpg");
    Object.defineProperty(huge, "size", { value: 20 * 1024 * 1024 + 1 });
    fireEvent.drop(zone, { dataTransfer: transfer([huge]) });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("huge.jpg: each photo must be 20 MB or smaller.");
    fireEvent.drop(zone, { dataTransfer: transfer([new File([], "empty.png", { type: "image/png" })]) });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("empty.png is empty. Choose another photo.");
    fireEvent.change(within(dialog).getByLabelText("Choose photos to upload"), { target: { files: [invalid] } });
    expect(within(dialog).getByText("keep.jpg")).toBeInTheDocument();
    const boundary = new File(["photo"], "camera.JPG");
    Object.defineProperty(boundary, "size", { value: 20 * 1024 * 1024 });
    fireEvent.drop(zone, { dataTransfer: transfer([boundary]) });
    expect(within(dialog).getByText("camera.JPG")).toBeInTheDocument();
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("prevents file navigation outside the target and clears drag feedback on cancellation", async () => {
    const { unmount, dialog, zone } = await openModal();
    fireEvent.dragEnter(zone, { dataTransfer: transfer() });
    const outside = createEvent.drop(document.body, { dataTransfer: transfer([photo()]) });
    fireEvent(document.body, outside);
    expect(outside.defaultPrevented).toBe(true);
    expect(within(dialog).queryByRole("list", { name: "Selected photos" })).toBeNull();
    expect(within(dialog).getByText("Drop photos here")).toBeInTheDocument();
    fireEvent.dragEnter(zone, { dataTransfer: transfer() });
    fireEvent.dragEnd(document);
    expect(within(dialog).getByText("Drop photos here")).toBeInTheDocument();
    fireEvent.dragEnter(zone, { dataTransfer: transfer() });
    fireEvent.blur(window);
    expect(within(dialog).getByText("Drop photos here")).toBeInTheDocument();
    unmount();
    const after = createEvent.drop(document.body, { dataTransfer: transfer([photo()]) });
    fireEvent(document.body, after);
    expect(after.defaultPrevented).toBe(false);
  });

  it("explains non-file drops and refuses more files while an upload is busy", async () => {
    let finish!: () => void;
    let attempts = 0;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    server.use(http.post("*/api/v1/vessels/v1/photos", async () => { attempts++; await pending; return HttpResponse.json({ id: "new-photo" }, { status: 201 }); }));
    const { user, dialog, zone } = await openModal();
    const link = createEvent.drop(zone, { dataTransfer: { files: [], types: ["text/uri-list"] } });
    fireEvent(zone, link);
    expect(link.defaultPrevented).toBe(true);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Drop photo files here, or choose photos.");
    const data = transfer([photo("keep.jpg")]);
    fireEvent.drop(zone, { dataTransfer: data });
    await user.click(within(dialog).getByRole("button", { name: "Add photos" }));
    await waitFor(() => expect(attempts).toBe(1));
    expect(within(dialog).getByRole("button", { name: "Choose photos" })).toBeDisabled();
    fireEvent.dragEnter(zone, { dataTransfer: data });
    fireEvent.dragOver(zone, { dataTransfer: data });
    expect(data.dropEffect).toBe("none");
    fireEvent.drop(zone, { dataTransfer: transfer([photo("blocked.jpg")]) });
    expect(within(dialog).queryByText("blocked.jpg")).toBeNull();
    expect(within(dialog).getByText("keep.jpg")).toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(attempts).toBe(1);
  });
});
