import { afterEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { syncContextFromLocation } from "../tenant/context";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import {
  DocumentsBox,
  deduplicateDocumentEvidence,
  filterDocumentsForVessel,
  type DocumentEvidenceItem,
} from "./DocumentsBox";
import { TIDELINE_COLORS } from "./tokens";

const ORIGINAL_INNER_WIDTH = window.innerWidth;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: width,
  });
}

function enterTown(slug: string, subPath: string) {
  window.history.pushState(null, "", `/${slug}${subPath}`);
  syncContextFromLocation();
}

afterEach(() => {
  setViewportWidth(ORIGINAL_INNER_WIDTH);
  enterTown("provincetown", "/account");
});

const DOC_SHARED: DocumentEvidenceItem = {
  id: "doc-shared-1",
  filename: "shared_registration_and_permit_packet_2026_very_long_filename_without_spaces.pdf",
  contentType: "application/pdf",
  sizeBytes: 245760,
  expiryDate: "2028-05-01",
  createdAt: "2026-10-10T15:00:00Z",
  finalizedAt: "2026-10-11T10:00:00Z",
  removedAt: null,
  downloadUrl: "/provincetown/api/v1/documents/doc-shared-1",
  sources: [
    { kind: "profile", label: "Profile: Driver's license", recordId: null },
    { kind: "vessel", label: "Vessel: Sea Breeze", recordId: "v1" },
    { kind: "permit", label: "Permit M-114", recordId: "perm-1" },
    { kind: "application", label: "Application #42", recordId: "app-1" },
  ],
  insurancePolicy: undefined,
};

const DOC_EXPIRED_CERT: DocumentEvidenceItem = {
  id: "doc-cert-expired",
  filename: "certificate-expired.pdf",
  contentType: "application/pdf",
  sizeBytes: 102400,
  expiryDate: null,
  createdAt: "2025-01-15T12:00:00Z",
  finalizedAt: "2025-01-20T12:00:00Z",
  removedAt: null,
  downloadUrl: "/provincetown/api/v1/admin/documents/doc-cert-expired",
  sources: [
    { kind: "insurance", label: "Insurance: Harbor Mutual", recordId: "pol-expired" },
  ],
  insurancePolicy: {
    id: "pol-expired",
    insuredName: "Jane Doe",
    provider: "Harbor Mutual",
    policyNumber: "HM-2025-09",
    effectiveDate: "2025-01-01",
    expiryDate: "2025-12-31",
    liabilityLimitCents: 50000000,
    hullId: "HIN-8821",
  },
};

const DOC_NO_DATES: DocumentEvidenceItem = {
  id: "doc-no-dates",
  filename: "policy-missing-dates.pdf",
  contentType: "image/png",
  sizeBytes: 512,
  expiryDate: null,
  createdAt: "2026-09-01T12:00:00Z",
  finalizedAt: null,
  removedAt: null,
  downloadUrl: "/provincetown/api/v1/documents/doc-no-dates",
  sources: [{ kind: "insurance", label: "Insurance: Jane Doe", recordId: "pol-nodate" }],
  insurancePolicy: {
    id: "pol-nodate",
    insuredName: "Jane Doe",
    provider: "",
    policyNumber: "POL-BLANK",
    effectiveDate: null,
    expiryDate: null,
    liabilityLimitCents: null,
  },
};

describe("DocumentsBox", () => {
  it("deduplicates files by id, lists every authorized source label, and formats mono/tabular/wrap-anywhere tokens", async () => {
    const mineCalls: string[] = [];
    const adminCalls: string[] = [];
    server.use(
      http.get("*/api/v1/documents/mine", ({ request }) => {
        mineCalls.push(new URL(request.url).pathname);
        // Include a duplicate id entry to verify client-side deduplication alongside multi-source backend items.
        return HttpResponse.json([
          DOC_SHARED,
          {
            ...DOC_SHARED,
            sources: [{ kind: "vessel", label: "Vessel: Sea Breeze", recordId: "v1" }],
          },
          DOC_EXPIRED_CERT,
          DOC_NO_DATES,
        ]);
      }),
      http.get("*/api/v1/admin/*", ({ request }) => {
        adminCalls.push(new URL(request.url).pathname);
        return HttpResponse.json([]);
      }),
    );

    const { container } = renderWithProviders(
      <DocumentsBox source={{ kind: "mine" }} mode="personal" />,
      { route: "/account" },
    );

    const region = await screen.findByRole("region", { name: "Documents" });
    const sharedLink = await within(region).findByRole("link", {
      name: DOC_SHARED.filename,
    });
    expect(container.querySelector(".tideline-surface")).toBeInTheDocument();
    expect(mineCalls).toEqual(["/provincetown/api/v1/documents/mine"]);
    expect(adminCalls).toEqual([]);

    const docLinks = within(region).getAllByRole("link");
    expect(docLinks).toHaveLength(3);

    // Deduplicated shared file renders once with all 4 source labels and Customer downloadUrl.
    expect(sharedLink).toHaveAttribute(
      "href",
      "/provincetown/api/v1/documents/doc-shared-1",
    );
    expect(sharedLink).toHaveClass("wrap-anywhere", "min-w-0", "min-h-11");
    expect(within(region).getByText("Profile: Driver's license")).toBeInTheDocument();
    expect(within(region).getAllByText("Vessel: Sea Breeze")).toHaveLength(1);
    expect(within(region).getByText("M-114")).toHaveClass("tideline-mono");
    expect(within(region).getByText("#42")).toHaveClass("tideline-mono");

    // Tabular size and dates.
    expect(within(region).getByText("240 KB")).toHaveClass("tideline-tabular");
    expect(within(region).getByText("Uploaded Oct 10, 2026")).toHaveClass(
      "tideline-tabular",
    );

    // Valid/finalized doc uses held StateGlyph; expired policy uses lapses_soon in #C8197C.
    expect(
      region.querySelector('svg[data-state="held"][data-shape="dot"]'),
    ).toBeInTheDocument();
    const expiredSvg = region.querySelector(
      'svg[data-state="lapses_soon"][data-shape="ringed-dot"]',
    );
    expect(expiredSvg).toBeInTheDocument();
    expect(expiredSvg!.innerHTML).toContain(TIDELINE_COLORS.magenta);
    expect(within(region).getByText("Expired")).toBeInTheDocument();

    // Even if payload had /admin/documents/..., Customer mode enforces /documents/{id}.
    const certLink = within(region).getByRole("link", {
      name: "certificate-expired.pdf",
    });
    expect(certLink).toHaveAttribute(
      "href",
      "/provincetown/api/v1/documents/doc-cert-expired",
    );
    expect(within(region).getByText("Harbor Mutual")).toBeInTheDocument();
    expect(within(region).getByText("HM-2025-09")).toHaveClass("tideline-mono");
    expect(within(region).getByText("HIN-8821")).toHaveClass("tideline-mono");
    expect(within(region).getByText("Expired Dec 31, 2025")).toHaveClass(
      "tideline-tabular",
    );

    // Missing policy dates and blank provider are omitted cleanly (no "?" or "null").
    expect(within(region).getByText("POL-BLANK")).toHaveClass("tideline-mono");
    expect(within(region).queryByText(/\?|null|Invalid Date/)).toBeNull();

    // No verification or edit controls until #229 and #243.
    expect(
      within(region).queryByRole("button", { name: /check|verify|edit|remove|delete|add/i }),
    ).toBeNull();
  });

  it("uses /<slug>/api/v1/admin/documents/{id} in Admin mode for users and vessels without calling /documents/mine", async () => {
    enterTown("gloucester", "/console/users/u1");
    const calls: string[] = [];
    server.use(
      http.get("*/gloucester/api/v1/tenant", () =>
        HttpResponse.json({
          slug: "gloucester",
          name: "Gloucester Harbor",
          theme: { primaryColor: "#0ea5e9" },
        }),
      ),
      http.get("*/gloucester/api/v1/auth/me", () =>
        HttpResponse.json({
          id: "admin-1",
          email: "hm@gloucester.test",
          role: "admin",
          realm: "tenant",
          displayName: "HM",
          emailVerified: true,
        }),
      ),
      http.get("*/api/v1/documents/mine", ({ request }) => {
        calls.push(new URL(request.url).pathname);
        return HttpResponse.json([]);
      }),
      http.get("*/gloucester/api/v1/admin/users/u1/documents", ({ request }) => {
        calls.push(new URL(request.url).pathname);
        return HttpResponse.json([DOC_SHARED]);
      }),
      http.get("*/gloucester/api/v1/admin/vessels/v1/documents", ({ request }) => {
        calls.push(new URL(request.url).pathname);
        return HttpResponse.json([DOC_EXPIRED_CERT]);
      }),
    );

    const { rerender } = renderWithProviders(
      <DocumentsBox source={{ kind: "admin-user", userId: "u1" }} mode="admin" />,
      { route: "/console/users/u1" },
    );

    const userLink = await screen.findByRole("link", { name: DOC_SHARED.filename });
    expect(userLink).toHaveAttribute(
      "href",
      "/gloucester/api/v1/admin/documents/doc-shared-1",
    );

    rerender(
      <DocumentsBox source={{ kind: "admin-vessel", vesselId: "v1" }} mode="admin" />,
    );

    const vesselLink = await screen.findByRole("link", {
      name: "certificate-expired.pdf",
    });
    expect(vesselLink).toHaveAttribute(
      "href",
      "/gloucester/api/v1/admin/documents/doc-cert-expired",
    );
    expect(calls).toEqual([
      "/gloucester/api/v1/admin/users/u1/documents",
      "/gloucester/api/v1/admin/vessels/v1/documents",
    ]);
  });

  it("distinguishes loading, inline Retry error, and empty states at 390 px with 44 px targets", async () => {
    setViewportWidth(390);
    let fail = true;
    server.use(
      http.get("*/api/v1/documents/mine", () => {
        if (fail) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }
        return HttpResponse.json([]);
      }),
    );

    const { user } = renderWithProviders(
      <DocumentsBox source={{ kind: "mine" }} mode="personal" />,
      { route: "/account" },
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Documents could not be loaded.");
    expect(screen.queryByText("No documents yet.")).toBeNull();

    const retryBtn = screen.getByRole("button", { name: "Retry" });
    expect(retryBtn).toHaveClass("min-h-11");

    fail = false;
    await user.click(retryBtn);

    expect(await screen.findByText("No documents yet.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps deduplication and vessel filtering pure and excludes plain text entries without filename/id", () => {
    const merged = deduplicateDocumentEvidence([
      DOC_SHARED,
      {
        ...DOC_SHARED,
        sources: [{ kind: "permit", label: "Permit M-114", recordId: "perm-1" }],
      },
      // Guard against malformed/non-document objects.
      { ...DOC_SHARED, id: "", filename: "not-a-doc" },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].sources).toHaveLength(4);

    const profileOnly: DocumentEvidenceItem = {
      id: "doc-prof",
      filename: "license.pdf",
      contentType: "application/pdf",
      sizeBytes: 1200,
      createdAt: "2026-10-01T00:00:00Z",
      downloadUrl: "/provincetown/api/v1/documents/doc-prof",
      sources: [{ kind: "profile", label: "Profile: Driver's license", recordId: null }],
    };
    const otherVessel: DocumentEvidenceItem = {
      ...DOC_SHARED,
      id: "doc-v2",
      sources: [{ kind: "vessel", label: "Vessel: Big Yak", recordId: "v2" }],
    };

    const filtered = filterDocumentsForVessel(
      [DOC_SHARED, DOC_EXPIRED_CERT, profileOnly, otherVessel],
      { vesselId: "v1", insurancePolicyId: "pol-expired", recordIds: ["perm-1"] },
    );
    expect(filtered.map((d) => d.id)).toEqual(["doc-shared-1", "doc-cert-expired"]);
  });
});
