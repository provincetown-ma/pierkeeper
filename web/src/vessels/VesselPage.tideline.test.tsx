import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { syncContextFromLocation } from "../tenant/context";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { defaultMe, defaultTenant, server } from "../test/server";
import { logbookItem } from "../test/logbook";
import VesselPage from "./VesselPage";

const ORIGINAL_INNER_WIDTH = window.innerWidth;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: width });
}

afterEach(() => {
  setViewportWidth(ORIGINAL_INNER_WIDTH);
  enterTown("provincetown", "/console/vessels/v1");
});

function enterTown(slug: string, subPath: string) {
  window.history.pushState(null, "", `/${slug}${subPath}`);
  syncContextFromLocation();
}

const adminVessel = {
  id: "v1",
  userId: "ident-1",
  ownerMemberId: "m1",
  ownerEmail: "jane@x.test",
  ownerName: "Jane Doe",
  vesselTypeId: "vt-power",
  typeName: "Powerboat",
  name: "Sea Breeze",
  lengthFt: 24,
  commercial: false,
  insurancePolicyId: "pol1",
  fieldValues: { registration_number: "MA123" },
  heroPhotoId: null,
  removedAt: null,
  insurance: {
    id: "pol1",
    insuredName: "Jane Doe",
    provider: "Marine Mutual",
    policyNumber: "P-1",
    effectiveDate: "2025-01-01",
    expiryDate: "2099-06-30",
  },
};

describe("VesselPage — Tideline Details shell", () => {
  it("renders the shared Tideline shell, 1/3 + 2/3 layout, StateGlyphs, and heading hierarchy without Arrange boxes", async () => {
    server.use(
      http.get("*/api/v1/admin/vessels/v1", () => HttpResponse.json(adminVessel)),
      http.get("*/api/v1/admin/vessels/v1/photos", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/activity", () =>
        HttpResponse.json({
          items: [logbookItem(1, { summary: "Inspected hull", vesselId: "v1" })],
          latestRecordedAt: new Date().toISOString(),
        }),
      ),
    );

    const { container } = renderWithProviders(<VesselPage mode="admin" />, {
      route: "/console/vessels/v1",
      path: "/console/vessels/:id",
    });

    const header = await screen.findByRole("banner", { name: "Vessel overview" });
    expect(screen.getByRole("main")).toHaveClass("tideline-surface", "tideline-type");
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();

    const h1 = within(header).getByRole("heading", { level: 1, name: "Sea Breeze" });
    expect(h1).toBeInTheDocument();

    expect(header.querySelector('svg[data-state="open"][data-shape="open-ring"]')).toBeInTheDocument();
    expect(header.querySelector('svg[data-state="held"][data-shape="dot"]')).toBeInTheDocument();
    expect(within(header).getByText("No active permits")).toBeVisible();
    expect(within(header).getByText("Policy expires Jun 30, 2099")).toBeVisible();

    const grid = container.querySelector('[data-details-grid="two-column"]');
    expect(grid).toHaveClass("grid-cols-1", "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]");

    const leftCol = container.querySelector('[data-details-column="left"]') as HTMLElement;
    const rightCol = container.querySelector('[data-details-column="right"]') as HTMLElement;
    expect(header.compareDocumentPosition(leftCol) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(leftCol.compareDocumentPosition(rightCol) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const h2Headings = screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent);
    expect(h2Headings).toEqual([
      "Vessel details",
      "Related people",
      "Permits & waitlists",
      "Documents",
      "Tender links",
      "Logbook",
    ]);

    expect(screen.queryByText(/arrange boxes/i)).not.toBeInTheDocument();
  });

  it("places capability-driven state banners above FactsBox using the /<slug> municipality context", async () => {
    enterTown("gloucester", "/console/vessels/v1");
    server.use(
      http.get("*/gloucester/api/v1/tenant", () =>
        HttpResponse.json({
          ...defaultTenant,
          slug: "gloucester",
          name: "Gloucester Harbor",
          features: {
            chart: true,
            townSheet: true,
            messaging: false,
            waitlists: true,
            permits: true,
          },
        }),
      ),
      http.get("*/gloucester/api/v1/auth/me", () =>
        HttpResponse.json({
          ...defaultMe,
          role: "",
          realm: "tenant",
          isPlatformAdmin: true,
          permissions: [],
        }),
      ),
      http.get("*/gloucester/api/v1/admin/vessels/v1", () =>
        HttpResponse.json({
          ...adminVessel,
          removedAt: "2026-10-10T15:00:00Z",
          insurance: { ...adminVessel.insurance, expiryDate: "2020-01-01" },
        }),
      ),
      http.get("*/gloucester/api/v1/admin/vessels/v1/photos", () => HttpResponse.json([])),
      http.get("*/gloucester/api/v1/admin/vessels/v1/records", () => HttpResponse.json([])),
      http.get("*/gloucester/api/v1/admin/vessels/v1/tender-links", () =>
        HttpResponse.json({ vesselId: "v1", tenders: [], parentVessels: [] }),
      ),
      http.get("*/gloucester/api/v1/admin/vessels/v1/messages", () =>
        HttpResponse.json({
          id: null,
          vesselId: "v1",
          vesselName: "Sea Breeze",
          ownerMemberId: "m1",
          ownerName: "Jane Doe",
          removedAt: "2026-10-10T15:00:00Z",
          awaitingOwner: false,
          readAt: null,
          canSend: false,
          cannotSendReason: null,
          messages: [],
        }),
      ),
      http.get("*/gloucester/api/v1/admin/vessels/v1/timeline", () => HttpResponse.json([])),
      http.post("*/gloucester/api/v1/admin/vessels/v1/messages/read", () =>
        new HttpResponse(null, { status: 204 }),
      ),
      http.get("*/gloucester/api/v1/admin/activity", () =>
        HttpResponse.json({ items: [], latestRecordedAt: new Date().toISOString() }),
      ),
      http.get("*/gloucester/api/v1/admin/activity/counts", () =>
        HttpResponse.json({ counts: {} }),
      ),
      http.get("*/gloucester/api/v1/vessel-types", () => HttpResponse.json([])),
      http.get("*/gloucester/api/v1/admin/users/:id/profile", () =>
        HttpResponse.json({ fields: [], values: {} }),
      ),
    );

    renderWithProviders(<VesselPage mode="admin" />, {
      route: "/console/vessels/v1",
      path: "/console/vessels/:id",
    });

    const header = await screen.findByRole("banner", { name: "Vessel overview" });
    const supportBanner = screen.getByRole("status", { name: "Support view" });
    const msgBanner = screen.getByRole("note", { name: "Messaging is off in Gloucester Harbor." });
    const removedBanner = screen.getByRole("note", { name: "Removed vessel" });

    expect(supportBanner).toHaveTextContent("Support view · Gloucester Harbor");
    expect(supportBanner.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(msgBanner.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(removedBanner.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(
      header.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]'),
    ).toBeInTheDocument();
  });

  it("shows a capability banner and disables the composer when messaging is disabled in the municipality", async () => {
    enterTown("wellfleet", "/account/vessels/v1");
    server.use(
      http.get("*/wellfleet/api/v1/tenant", () =>
        HttpResponse.json({
          ...defaultTenant,
          slug: "wellfleet",
          name: "Wellfleet Harbor",
          features: {
            chart: true,
            townSheet: true,
            messaging: false,
            waitlists: true,
            permits: true,
          },
        }),
      ),
      http.get("*/wellfleet/api/v1/auth/me", () =>
        HttpResponse.json({
          ...defaultMe,
          role: "",
          realm: "tenant",
          isPlatformAdmin: true,
          permissions: [],
        }),
      ),
      http.get("*/wellfleet/api/v1/vessels/v1", () =>
        HttpResponse.json({
          id: "v1",
          vesselTypeId: "vt-kayak",
          typeName: "Kayak",
          name: "Lil Yak",
          lengthFt: 12,
          commercial: false,
          insurancePolicyId: null,
          fieldValues: {},
          heroPhotoId: null,
        }),
      ),
      http.get("*/wellfleet/api/v1/vessel-types", () => HttpResponse.json([])),
      http.get("*/wellfleet/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.get("*/wellfleet/api/v1/vessels/v1/photos", () => HttpResponse.json([])),
      http.get("*/wellfleet/api/v1/vessels/v1/records", () => HttpResponse.json([])),
      http.get("*/wellfleet/api/v1/vessels/v1/messages", () =>
        HttpResponse.json({
          id: null,
          vesselId: "v1",
          vesselName: "Lil Yak",
          ownerMemberId: null,
          ownerName: "",
          removedAt: null,
          awaitingOwner: false,
          readAt: null,
          canSend: false,
          cannotSendReason: null,
          messages: [],
        }),
      ),
      http.get("*/wellfleet/api/v1/vessels/v1/timeline", () => HttpResponse.json([])),
      http.post("*/wellfleet/api/v1/vessels/v1/messages/read", () =>
        new HttpResponse(null, { status: 204 }),
      ),
    );

    renderWithProviders(<VesselPage mode="personal" />, {
      route: "/account/vessels/v1",
      path: "/account/vessels/:id",
    });

    expect(
      await screen.findByRole("note", { name: "Messaging is off in Wellfleet Harbor." }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Support view" })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Logbook" })).getByText(
        "Messaging is off in Wellfleet Harbor.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send to/ })).toBeNull();
  });

  it("renders the shared Tideline layout, FactsBox, and FieldsBox on /account/vessels/:id without a duplicate gallery", async () => {
    enterTown("provincetown", "/account/vessels/v1");
    server.use(
      http.get("*/api/v1/vessels/v1", () =>
        HttpResponse.json({
          id: "v1",
          vesselTypeId: "vt-power",
          typeName: "Powerboat",
          name: "Lil Yak",
          lengthFt: 18,
          commercial: false,
          insurancePolicyId: null,
          fieldValues: { registration_number: "MA42" },
          heroPhotoId: null,
        }),
      ),
      http.get("*/api/v1/vessel-types", () =>
        HttpResponse.json([
          {
            id: "vt-power",
            name: "Powerboat",
            slug: "powerboat",
            insuranceShow: "never",
            insuranceRequired: "optional",
            fields: [
              { key: "registration_number", label: "Registration #", type: "text", show: "always", requirement: "optional" },
              { key: "color", label: "Color", type: "text", show: "always", requirement: "optional" },
            ],
          },
        ]),
      ),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
    );

    const { container } = renderWithProviders(<VesselPage mode="personal" />, {
      route: "/account/vessels/v1",
      path: "/account/vessels/:id",
    });

    const header = await screen.findByRole("banner", { name: "Vessel overview" });
    expect(screen.getByRole("main")).toHaveClass("tideline-surface", "tideline-type");
    const grid = container.querySelector('[data-details-grid="two-column"]');
    expect(grid).toHaveClass("grid-cols-1", "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]");
    const leftCol = container.querySelector('[data-details-column="left"]') as HTMLElement;
    const rightCol = container.querySelector('[data-details-column="right"]') as HTMLElement;
    expect(header.compareDocumentPosition(leftCol) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(leftCol.compareDocumentPosition(rightCol) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const facts = screen.getByRole("region", { name: "Vessel details" });
    expect(within(facts).getByRole("button", { name: "Add Color" })).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: "Logbook" })).toHaveLength(1);
    expect(await screen.findAllByRole("group", { name: "Reply" })).toHaveLength(1);
    expect(screen.queryByRole("list", { name: "Photos" })).toBeNull();
  });

  it("mounts DocumentsBox inside Documents alongside VesselInsurance in Admin view with retry, deduplication, and no /documents/mine call", async () => {
    enterTown("provincetown", "/console/vessels/v1");
    let mineCalls = 0;
    let vesselDocCalls = 0;
    server.use(
      http.get("*/api/v1/admin/vessels/v1", () => HttpResponse.json(adminVessel)),
      http.get("*/api/v1/admin/vessels/v1/photos", () => HttpResponse.json([])),
      http.get("*/api/v1/documents/mine", () => {
        mineCalls++;
        return HttpResponse.json([]);
      }),
      http.get("*/api/v1/admin/vessels/v1/documents", () => {
        vesselDocCalls++;
        if (vesselDocCalls === 1) {
          return HttpResponse.json({ message: "Temporary error" }, { status: 503 });
        }
        return HttpResponse.json([
          {
            id: "doc-vessel-1",
            filename: "sea_breeze_registration_and_mooring_evidence_long_name.pdf",
            contentType: "application/pdf",
            sizeBytes: 15360,
            expiryDate: null,
            createdAt: "2026-10-10T12:00:00Z",
            finalizedAt: "2026-10-12T12:00:00Z",
            downloadUrl: "/provincetown/api/v1/admin/documents/doc-vessel-1",
            sources: [
              { kind: "vessel", label: "Vessel: Sea Breeze", recordId: "v1" },
              { kind: "permit", label: "Permit M-114", recordId: "perm-1" },
            ],
            insurancePolicy: null,
          },
        ]);
      }),
    );

    const { user } = renderWithProviders(<VesselPage mode="admin" />, {
      route: "/console/vessels/v1",
      path: "/console/vessels/:id",
    });

    const docsRegion = await screen.findByRole("region", { name: "Documents" });
    // VesselInsurance stays visible even while DocumentsBox errors.
    expect(within(docsRegion).getByText("Marine Mutual")).toBeInTheDocument();
    expect(await within(docsRegion).findByRole("alert")).toHaveTextContent(
      "Documents could not be loaded.",
    );

    await user.click(within(docsRegion).getByRole("button", { name: "Retry" }));
    const fileLink = await within(docsRegion).findByRole("link", {
      name: "sea_breeze_registration_and_mooring_evidence_long_name.pdf",
    });
    expect(fileLink).toHaveAttribute(
      "href",
      "/provincetown/api/v1/admin/documents/doc-vessel-1",
    );
    expect(fileLink).toHaveClass("wrap-anywhere");
    expect(within(docsRegion).getByText("Vessel: Sea Breeze")).toBeInTheDocument();
    expect(within(docsRegion).getByText("M-114")).toHaveClass("tideline-mono");
    expect(within(docsRegion).queryByText("MA123")).toBeNull();
    expect(mineCalls).toBe(0);
    expect(vesselDocCalls).toBe(2);
  });

  it("mounts DocumentsBox on Customer vessel page at 390 px, filters /documents/mine to that vessel, and never calls admin endpoints", async () => {
    setViewportWidth(390);
    enterTown("provincetown", "/account/vessels/v1");
    let adminDocCalls = 0;
    server.use(
      http.get("*/api/v1/vessels/v1", () =>
        HttpResponse.json({
          id: "v1",
          vesselTypeId: "vt-power",
          typeName: "Powerboat",
          name: "Lil Yak",
          lengthFt: 18,
          commercial: false,
          insurancePolicyId: "pol-1",
          fieldValues: { registration_number: "MA42", notes: "Plain text field" },
          heroPhotoId: null,
        }),
      ),
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
      http.get("*/api/v1/insurance-policies/mine", () =>
        HttpResponse.json([
          {
            id: "pol-1",
            insuredName: "Jane Boater",
            provider: "Coastal Insurance",
            policyNumber: "CI-99",
            effectiveDate: null,
            expiryDate: null,
          },
        ]),
      ),
      http.get("*/api/v1/admin/*", () => {
        adminDocCalls++;
        return HttpResponse.json([]);
      }),
      http.get("*/api/v1/documents/mine", () =>
        HttpResponse.json([
          {
            id: "doc-cert-1",
            filename: "coastal-certificate.pdf",
            contentType: "application/pdf",
            sizeBytes: 4096,
            expiryDate: null,
            createdAt: "2026-10-05T12:00:00Z",
            finalizedAt: null,
            downloadUrl: "/provincetown/api/v1/documents/doc-cert-1",
            sources: [
              { kind: "insurance", label: "Insurance: Coastal Insurance", recordId: "pol-1" },
            ],
            insurancePolicy: {
              id: "pol-1",
              insuredName: "Jane Boater",
              provider: "Coastal Insurance",
              policyNumber: "CI-99",
              effectiveDate: null,
              expiryDate: null,
            },
          },
          {
            id: "doc-profile-only",
            filename: "drivers-license.pdf",
            contentType: "application/pdf",
            sizeBytes: 2048,
            createdAt: "2026-10-01T12:00:00Z",
            downloadUrl: "/provincetown/api/v1/documents/doc-profile-only",
            sources: [{ kind: "profile", label: "Profile: Driver's license", recordId: null }],
          },
        ]),
      ),
    );

    renderWithProviders(<VesselPage mode="personal" />, {
      route: "/account/vessels/v1",
      path: "/account/vessels/:id",
    });

    const docsRegion = await screen.findByRole("region", { name: "Documents" });
    const certLink = await within(docsRegion).findByRole("link", {
      name: "coastal-certificate.pdf",
    });
    expect(certLink).toHaveAttribute(
      "href",
      "/provincetown/api/v1/documents/doc-cert-1",
    );
    expect(certLink).toHaveClass("min-h-11");
    expect(within(docsRegion).getByRole("link", { name: "Manage insurance" })).toHaveClass(
      "min-h-11",
    );
    expect(within(docsRegion).queryByText("drivers-license.pdf")).toBeNull();
    expect(within(docsRegion).queryByText("Plain text field")).toBeNull();
    expect(within(docsRegion).queryByText(/\?|null|Invalid Date/)).toBeNull();
    expect(adminDocCalls).toBe(0);
  });

  it("renders verified Manager/Associate role badges on /account/vessels/:id without calling /admin/* or showing Owner", async () => {
    enterTown("provincetown", "/account/vessels/v1");
    const adminPaths: string[] = [];
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({
          ...defaultMe,
          role: "user",
          email: "jane@x.test",
          displayName: "Jane Doe",
        }),
      ),
      http.get("*/api/v1/vessels/v1", () =>
        HttpResponse.json({
          id: "v1",
          vesselTypeId: "vt-power",
          typeName: "Powerboat",
          name: "Lil Yak",
          lengthFt: 18,
          commercial: false,
          insurancePolicyId: null,
          fieldValues: { registration_number: "MA42" },
          heroPhotoId: null,
          roles: [
            {
              role: "Manager",
              identityId: "ident-1",
              userId: null,
              displayName: "Jane Doe",
              email: "jane@x.test",
              verified: true,
            },
            {
              role: "Associate",
              identityId: "ident-2",
              userId: null,
              displayName: "Sam Helper",
              email: "sam@x.test",
              verified: true,
            },
          ],
        }),
      ),
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.all("*/api/v1/admin/*", ({ request }) => {
        adminPaths.push(new URL(request.url).pathname);
        return HttpResponse.json({ message: "Forbidden" }, { status: 403 });
      }),
    );

    renderWithProviders(<VesselPage mode="personal" />, {
      route: "/account/vessels/v1",
      path: "/account/vessels/:id",
    });

    const header = await screen.findByRole("banner", { name: "Vessel overview" });
    expect(within(header).getByText("Manager")).toBeInTheDocument();
    expect(within(header).getByText("Associate")).toBeInTheDocument();
    expect(screen.queryByText("Owner")).toBeNull();
    expect(screen.queryByRole("region", { name: "Tender links" })).toBeNull();
    expect(adminPaths).toEqual([]);
  });
});
