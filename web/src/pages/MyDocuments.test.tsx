import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import type { components } from "@harbor/core";
import MyDocuments from "./MyDocuments";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

type DocumentEvidenceItem = components["schemas"]["DocumentEvidenceItem"];

const activeUpload: DocumentEvidenceItem = {
  id: "doc-1",
  filename: "drivers-license.pdf",
  contentType: "application/pdf",
  sizeBytes: 20480,
  expiryDate: "2030-05-01",
  createdAt: "2026-10-01T12:00:00Z",
  finalizedAt: null,
  removedAt: null,
  downloadUrl: "/provincetown/api/v1/documents/doc-1",
  sources: [{ kind: "upload", label: "Uploaded document" }],
};

const finalizedDoc: DocumentEvidenceItem = {
  id: "doc-2",
  filename: "permit-proof.pdf",
  contentType: "application/pdf",
  sizeBytes: 51200,
  expiryDate: null,
  createdAt: "2026-09-15T10:00:00Z",
  finalizedAt: "2026-09-20T14:00:00Z",
  removedAt: null,
  downloadUrl: "/provincetown/api/v1/documents/doc-2",
  sources: [{ kind: "permit", label: "Permit M-14" }],
};

const archivedDoc: DocumentEvidenceItem = {
  id: "doc-3",
  filename: "old-coi.pdf",
  contentType: "application/pdf",
  sizeBytes: 15360,
  expiryDate: "2027-01-01",
  createdAt: "2026-08-01T09:00:00Z",
  finalizedAt: null,
  removedAt: "2026-10-10T15:30:00Z",
  downloadUrl: "/provincetown/api/v1/documents/doc-3",
  sources: [{ kind: "insurance", label: "Insurance: Harbor Mutual" }],
  insurancePolicy: {
    id: "pol-1",
    insuredName: "Jane Boater",
    provider: "Harbor Mutual",
    policyNumber: "HM-99",
  },
};

describe("MyDocuments", () => {
  it("lists active documents with download links and hides remove on finalized documents", async () => {
    server.use(
      http.get("*/api/v1/documents/mine", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("archived") === "true") {
          return HttpResponse.json([archivedDoc]);
        }
        return HttpResponse.json([activeUpload, finalizedDoc]);
      }),
    );

    renderWithProviders(<MyDocuments />, {
      route: "/account/documents",
      routes: [{ path: "/account/documents", element: <MyDocuments /> }],
    });

    const list = await screen.findByRole("list", { name: "Documents" });
    const link1 = within(list).getByRole("link", { name: "drivers-license.pdf" });
    expect(link1).toHaveAttribute("href", "/provincetown/api/v1/documents/doc-1");
    expect(within(list).getByText(/20 KB/)).toBeInTheDocument();
    expect(within(list).getByText(/May 1, 2030/)).toBeInTheDocument();

    expect(within(list).getByRole("link", { name: "permit-proof.pdf" })).toBeInTheDocument();
    expect(within(list).getByText("Approved permit")).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Remove drivers-license.pdf" })).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: "Remove permit-proof.pdf" })).toBeNull();
  });

  it("soft-deletes an unfinalized document, shows it in Archived, and restores it", async () => {
    let docs = [activeUpload, finalizedDoc];
    let arch = [archivedDoc];

    server.use(
      http.get("*/api/v1/documents/mine", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("archived") === "true") {
          return HttpResponse.json(arch);
        }
        return HttpResponse.json(docs);
      }),
      http.delete("*/api/v1/documents/doc-1", () => {
        docs = [finalizedDoc];
        arch = [
          { ...activeUpload, removedAt: "2026-10-12T10:00:00Z" },
          archivedDoc,
        ];
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/documents/doc-1/restore", () => {
        docs = [activeUpload, finalizedDoc];
        arch = [archivedDoc];
        return HttpResponse.json({
          id: activeUpload.id,
          originalFilename: activeUpload.filename,
          contentType: activeUpload.contentType,
          sizeBytes: activeUpload.sizeBytes,
          expiryDate: activeUpload.expiryDate,
          finalizedAt: null,
          createdAt: activeUpload.createdAt,
          removedAt: null,
        });
      }),
    );

    const { user } = renderWithProviders(<MyDocuments />, {
      route: "/account/documents",
      routes: [{ path: "/account/documents", element: <MyDocuments /> }],
    });

    await screen.findByRole("link", { name: "drivers-license.pdf" });
    await user.click(screen.getByRole("button", { name: "Remove drivers-license.pdf" }));
    await user.click(screen.getByRole("button", { name: "Confirm remove drivers-license.pdf" }));

    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "drivers-license.pdf" })).toBeNull(),
    );
    expect(await screen.findByText("drivers-license.pdf moved to archive.")).toBeInTheDocument();

    // Switch to Archived tab: removed document shows without a download link and has Restore.
    await user.click(screen.getByRole("tab", { name: "Archived" }));
    const archivedList = await screen.findByRole("list", { name: "Archived documents" });
    expect(within(archivedList).getByText("drivers-license.pdf")).toBeInTheDocument();
    expect(within(archivedList).getByText("old-coi.pdf")).toBeInTheDocument();
    expect(within(archivedList).queryByRole("link", { name: "drivers-license.pdf" })).toBeNull();

    // Restore drivers-license.pdf -> returns to Active and disappears from Archived.
    await user.click(within(archivedList).getByRole("button", { name: "Restore drivers-license.pdf" }));
    expect(await screen.findByText("drivers-license.pdf restored.")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(screen.getByRole("list", { name: "Archived documents" })).queryByText("drivers-license.pdf")).toBeNull(),
    );

    await user.click(screen.getByRole("tab", { name: "Active" }));
    expect(await screen.findByRole("link", { name: "drivers-license.pdf" })).toBeInTheDocument();
  });

  it("shows inline error flashes on 409 remove refusal and restore failure", async () => {
    server.use(
      http.get("*/api/v1/documents/mine", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("archived") === "true") {
          return HttpResponse.json([archivedDoc]);
        }
        return HttpResponse.json([activeUpload]);
      }),
      http.delete("*/api/v1/documents/doc-1", () => new HttpResponse(null, { status: 409 })),
      http.post("*/api/v1/documents/doc-3/restore", () =>
        HttpResponse.json({ message: "This archived document does not exist." }, { status: 404 }),
      ),
    );

    const { user } = renderWithProviders(<MyDocuments />, {
      route: "/account/documents",
      routes: [{ path: "/account/documents", element: <MyDocuments /> }],
    });

    await screen.findByRole("link", { name: "drivers-license.pdf" });
    await user.click(screen.getByRole("button", { name: "Remove drivers-license.pdf" }));
    await user.click(screen.getByRole("button", { name: "Confirm remove drivers-license.pdf" }));
    expect(
      await screen.findByText("This document is part of an approved permit and cannot be removed."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Archived" }));
    await user.click(await screen.findByRole("button", { name: "Restore old-coi.pdf" }));
    expect(
      await screen.findByText("This archived document does not exist."),
    ).toBeInTheDocument();
  });
});
