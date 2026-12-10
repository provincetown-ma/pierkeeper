import { controlledPhotoUploads } from "../test/photoUploads";
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import PersonPage from "./PersonPage";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

const ORIGINAL_INNER_WIDTH = window.innerWidth;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: width });
}

// The personal view is the SAME page as the admin's, without the admin-only detail: no role or
// account badges, no deactivate, no invoice actions; links go to the person's own pages.
describe("PersonPage — personal view (My account)", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user", email: "jane@x.test", displayName: "Jane Boater" })),
      http.get("*/api/v1/me/profile", () =>
        HttpResponse.json({
          fields: [{ key: "phone", label: "Phone", type: "text", requirement: "optional", builtIn: true }],
          values: { phone: "555-0101" },
        }),
      ),
      http.get("*/api/v1/vessels/mine", () =>
        HttpResponse.json([{ id: "v1", vesselTypeId: "t", typeName: "Kayak", name: "Sea Otter", lengthFt: 12, commercial: false, fieldValues: {} }]),
      ),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([{ id: "p1", permitTypeId: "t", permitTypeName: "Dock Box", permitNumber: "DB-1", status: "active", periodStart: "2026-09-01", periodEnd: "2027-03-01", conditional: false }]),
      ),
      http.get("*/api/v1/charges/mine", () =>
        HttpResponse.json({
          balanceCents: 5000,
          charges: [{ id: "c1", kind: "permit_fee", description: "Dock Box permit", amountCents: 5000, glCode: "g", status: "owed", permitId: "p1", invoiceId: "inv-1", createdAt: "2026-09-01T00:00:00Z" }],
        }),
      ),
      http.get("*/api/v1/invoices/mine", () =>
        HttpResponse.json({
          invoices: [{ id: "inv-1", reference: "2026-0001", status: "open", memo: "", issuedAt: "2026-09-01T00:00:00Z", totalCents: 5000, balanceCents: 5000, payments: [] }],
        }),
      ),
    );
  });

  it("shows the person's own permits, invoices, profile and vessels, with personal links", async () => {
    const { container } = renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    expect(await screen.findByRole("heading", { level: 1, name: "Jane Boater" })).toBeInTheDocument();
    const header = screen.getByRole("banner", { name: "My account" });
    expect(screen.getByRole("main")).toHaveClass("tideline-surface", "tideline-type");
    expect(container.querySelector('[data-details-grid="two-column"]')).toHaveClass(
      "grid-cols-1",
      "lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]",
    );
    expect(within(header).getByText("My account")).toBeInTheDocument();
    expect(within(header).getByRole("link", { name: "jane@x.test" })).toHaveAttribute("href", "mailto:jane@x.test");
    expect(within(header).getByText("$50.00 due")).toBeInTheDocument();
    expect(header.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]')).toBeInTheDocument();

    // Primary action uses Chart magenta.
    expect(screen.getByRole("link", { name: "Pay or reply in My permits →" })).toHaveClass("bg-tideline-magenta");

    // The record card links to the PERSONAL record page.
    expect(screen.getByRole("link", { name: /Open Dock Box DB-1/ })).toHaveAttribute("href", "/permits/DB-1");
    // The invoice links to the personal invoice page with Tideline mono/tabular typography and StateGlyph; no admin actions.
    const invoiceLink = screen.getByRole("link", { name: /Invoice 2026-0001/ });
    expect(invoiceLink).toHaveAttribute("href", "/invoices/inv-1");
    expect(within(invoiceLink).getByText("Invoice 2026-0001")).toHaveClass("tideline-mono");
    expect(within(invoiceLink).getByText("Open")).toBeInTheDocument();
    expect(invoiceLink.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]')).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    expect(screen.getByText("555-0101")).toBeInTheDocument();
    expect(screen.getByText("Sea Otter")).toBeInTheDocument();
    // Edits happen on the person's own pages.
    expect(screen.getByRole("link", { name: "Edit my profile" })).toHaveAttribute("href", "/account/profile");
    expect(screen.getAllByRole("link", { name: "Manage" }).map((a) => a.getAttribute("href"))).toEqual(["/account/vessels", "/account/insurance"]);

    expect(screen.queryByRole("region", { name: "Logbook" })).toBeNull();
    const footer = screen.getByRole("contentinfo", { name: "Viewer role" });
    expect(footer).toHaveTextContent("Seen as Customer");
    expect(within(footer).getByText("read own records")).toBeInTheDocument();
    expect(within(footer).getByText("pay invoices")).toBeInTheDocument();

    // No admin-only detail or auditor UI.
    expect(screen.queryByText("Boater")).toBeNull();
    expect(screen.queryByText(/auditor/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /block/i })).toBeNull();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("opens an insurance policy to show the coverage and the personal certificate link", async () => {
    server.use(
      http.get("*/api/v1/insurance-policies/mine", () =>
        HttpResponse.json([
          { id: "pol1", insuredName: "Jane Boater", provider: "Nantucket Mutual", policyNumber: "POL-42", effectiveDate: "2026-01-01", expiryDate: "2027-01-01", liabilityLimitCents: 50000000, hullId: "ABC12345D404", documentId: "d1" },
        ]),
      ),
    );
    renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    await userEvent.click(await screen.findByRole("button", { name: /Nantucket Mutual/i }));
    expect(screen.getByText("$500000.00")).toBeInTheDocument(); // lib/format's money() has no thousands separator
    expect(screen.getByText("ABC12345D404")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open the certificate/i })).toHaveAttribute("href", "/provincetown/api/v1/documents/d1");
  });

  it("sorts permits into Pending, Active and Expired, and invoices into Due, Paid and All with a date filter", async () => {
    server.use(
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([
          { id: "p1", permitTypeId: "t", permitTypeName: "Dock Box", permitNumber: "DB-1", status: "active", periodStart: "2026-09-01", periodEnd: "2027-03-01", conditional: false },
          { id: "p2", permitTypeId: "t", permitTypeName: "Kayak Rack", permitNumber: "K-1", status: "active", periodStart: "2026-01-01", periodEnd: null, conditional: false },
          { id: "p3", permitTypeId: "t", permitTypeName: "Mooring", permitNumber: "M-9", status: "expired", periodStart: "2025-01-01", periodEnd: "2025-12-31", conditional: false },
        ]),
      ),
      http.get("*/api/v1/invoices/mine", () =>
        HttpResponse.json({
          invoices: [
            { id: "inv-1", reference: "2026-0001", status: "open", memo: "", issuedAt: "2026-09-01T12:00:00Z", totalCents: 5000, balanceCents: 5000, payments: [] },
            { id: "inv-2", reference: "2025-0007", status: "paid", memo: "", issuedAt: "2025-03-01T12:00:00Z", totalCents: 3000, balanceCents: 0, payments: [] },
          ],
        }),
      ),
    );
    const { user } = renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    await screen.findByText("Jane Boater");

    // Something is outstanding (the Dock Box fee), so the page opens on Pending.
    const permitTabs = screen.getByRole("tablist", { name: "Permits and applications" });
    expect(within(permitTabs).getByRole("tab", { name: /Pending/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("link", { name: /Open Dock Box DB-1/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open Kayak Rack K-1/ })).toBeNull();

    await user.click(within(permitTabs).getByRole("tab", { name: /Active/ }));
    expect(screen.getByRole("link", { name: /Open Kayak Rack K-1/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Dock Box DB-1/ })).toBeInTheDocument(); // active AND pending
    expect(screen.queryByRole("link", { name: /Open Mooring M-9/ })).toBeNull();

    await user.click(within(permitTabs).getByRole("tab", { name: /Expired/ }));
    expect(screen.getByRole("link", { name: /Open Mooring M-9/ })).toBeInTheDocument();

    // Invoices open on Due.
    const invoiceTabs = screen.getByRole("tablist", { name: "Invoices" });
    expect(screen.getByRole("link", { name: /Invoice 2026-0001/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Invoice 2025-0007/ })).toBeNull();
    await user.click(within(invoiceTabs).getByRole("tab", { name: /Paid/ }));
    expect(screen.getByRole("link", { name: /Invoice 2025-0007/ })).toBeInTheDocument();

    // The date filter narrows every tab.
    await user.click(within(invoiceTabs).getByRole("tab", { name: /All/ }));
    await user.type(screen.getByLabelText("Issued from"), "2026-01-01");
    expect(screen.getByRole("link", { name: /Invoice 2026-0001/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Invoice 2025-0007/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear dates" }));
    expect(screen.getByRole("link", { name: /Invoice 2025-0007/ })).toBeInTheDocument();

    // The invoice year is a shortcut: it fills the dates with Jan 1 – Dec 31.
    await user.type(screen.getByLabelText("Invoice year"), "2025");
    expect(screen.getByLabelText("Issued from")).toHaveValue("2025-01-01");
    expect(screen.getByLabelText("to")).toHaveValue("2025-12-31");
    expect(screen.getByRole("link", { name: /Invoice 2025-0007/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Invoice 2026-0001/ })).toBeNull();

    // The permit year keeps permits whose term touches that year.
    await user.type(screen.getByLabelText("Permit year"), "2025");
    // Expired tab is still selected: the 2025 mooring is there.
    expect(screen.getByRole("link", { name: /Open Mooring M-9/ })).toBeInTheDocument();
    await user.click(within(permitTabs).getByRole("tab", { name: /Active/ }));
    // Both active permits start in 2026, so nothing active for 2025.
    expect(screen.getByText("Nothing here for 2025.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Permit year"));
    await user.type(screen.getByLabelText("Permit year"), "2027");
    // The Dock Box runs Sep 2026 – Mar 2027 and the Kayak Rack has no expiry: both are in 2027.
    expect(screen.getByRole("link", { name: /Open Dock Box DB-1/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Kayak Rack K-1/ })).toBeInTheDocument();
  });

  it("lets the person set a vessel's profile photo from its card", async () => {
    let heroBody: unknown = null;
    server.use(
      http.post("*/api/v1/vessels/v1/photos", () =>
        HttpResponse.json(
          { id: "p9", vesselId: "v1", source: "owner", sharedWithOwner: true, caption: "", width: 10, height: 10, sizeBytes: 1, createdAt: "2026-10-10T00:00:00Z", isHero: false },
          { status: 201 },
        ),
      ),
      http.put("*/api/v1/vessels/v1/hero", async ({ request }) => {
        heroBody = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    // Two pickers on the page: the person's own (the header) and the vessel's (the card).
    const buttons = await screen.findAllByRole("button", { name: "Add a profile photo" });
    expect(buttons).toHaveLength(2);
    const input = buttons[1].parentElement!.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["x"], "bow.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(heroBody).toEqual({ photoId: "p9" }));
    expect(await screen.findByText("Profile photo updated.")).toBeInTheDocument();
  });
  it("retries setting a vessel profile photo without re-uploading the saved image", async () => {
    const uploads = controlledPhotoUploads();
    let attempts = 0;
    server.use(http.put("*/api/v1/vessels/v1/hero", () => {
      attempts++;
      return attempts === 1 ? HttpResponse.json({ message: "Try again" }, { status: 503 }) : new HttpResponse(null, { status: 204 });
    }));
    const { user } = renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    const buttons = await screen.findAllByRole("button", { name: "Add a profile photo" });
    await user.upload(buttons[1].parentElement!.querySelector('input[type="file"]') as HTMLInputElement, new File(["x"], "vessel-profile.jpg", { type: "image/jpeg" }));
    const dialog = await screen.findByRole("dialog", { name: "Updating profile photo" });
    uploads.progress(0, 40, 100);
    expect(within(dialog).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    await uploads.complete(0, { id: "saved-photo" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Retry to set it without uploading again");
    await user.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(uploads.calls).toHaveLength(1);
    expect(attempts).toBe(2);
  });

  it("shows multi-queue waitlist pills in the header and waiting-since dates on rows, with personal links and omitted missing dates", async () => {
    server.use(
      http.get("*/api/v1/permits/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json({ balanceCents: 0, charges: [] })),
      http.get("*/api/v1/invoices/mine", () => HttpResponse.json({ invoices: [] })),
      http.get("*/api/v1/applications/mine", () =>
        HttpResponse.json([
          {
            id: "w-moor",
            kind: "point",
            status: "waitlisted",
            permitTypeName: "Mooring permit",
            reference: "2026-0010",
            waitlistPosition: 14,
            waitlistSize: 30,
            waitlistedAt: "2026-03-15T12:00:00Z",
          },
          {
            id: "w-rack",
            kind: "",
            status: "offered",
            permitTypeName: "Kayak rack",
            reference: "2025-0004",
            waitlistPosition: 1,
            waitlistSize: 3,
            waitlistedAt: "2025-08-10T00:00:00Z",
          },
          {
            id: "w-nodate",
            kind: "",
            status: "waitlisted",
            permitTypeName: "Skiff rack",
            reference: "2025-0005",
            waitlistPosition: 2,
            waitlistSize: 5,
            waitlistedAt: null,
          },
          {
            id: "w-old",
            kind: "",
            status: "withdrawn",
            permitTypeName: "Dinghy dock",
            reference: "2024-0001",
            waitlistPosition: 1,
            waitlistSize: 2,
            waitlistedAt: "2024-05-01T12:00:00Z",
          },
        ]),
      ),
    );
    const { user } = renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });

    const headerWaitlists = await screen.findByLabelText("Waitlist positions");
    const moorPill = within(headerWaitlists).getByRole("link", { name: /Mooring permit.*#14 of 30/ });
    expect(moorPill).toHaveAttribute("href", "/permits/w-moor");
    const rackPill = within(headerWaitlists).getByRole("link", { name: /Kayak rack.*#1 of 3.*Offered/ });
    expect(rackPill).toHaveAttribute("href", "/permits/w-rack");
    expect(within(headerWaitlists).queryByText(/Dinghy dock/)).toBeNull();

    const moorCard = screen.getByRole("link", { name: /Open Mooring permit 2026-0010/ }).closest("li") as HTMLElement;
    expect(moorCard).toHaveTextContent("On the waitlist (#14 of 30).");
    expect(moorCard).toHaveTextContent("Waiting since Mar 15, 2026");
    expect(within(moorCard).getByRole("link")).toHaveAttribute("href", "/permits/w-moor");

    const rackCard = screen.getByRole("link", { name: /Open Kayak rack 2025-0004/ }).closest("li") as HTMLElement;
    expect(rackCard).toHaveTextContent("Waitlist #1 of 3 · Waiting since Aug 10, 2025");

    const nodateCard = screen.getByRole("link", { name: /Open Skiff rack 2025-0005/ }).closest("li") as HTMLElement;
    expect(nodateCard).toHaveTextContent("On the waitlist (#2 of 5).");
    expect(nodateCard).not.toHaveTextContent("Waiting since");

    await user.type(screen.getByLabelText("Permit year"), "2026");
    expect(screen.queryByRole("link", { name: /Open Kayak rack 2025-0004/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Open Mooring permit 2026-0010/ }).closest("li")).toHaveTextContent("On the waitlist (#14 of 30).");
    expect(within(screen.getByLabelText("Waitlist positions")).getByRole("link", { name: /Kayak rack.*#1 of 3/ })).toBeInTheDocument();
  });

  it("surfaces sorted urgent items in the desktop Customer top bar with Pay and Reply", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () =>
        HttpResponse.json([
          {
            id: "a-awaiting",
            kind: "point",
            status: "awaiting_applicant",
            permitTypeName: "Mooring permit",
            reference: "2026-0012",
          },
          {
            id: "a-offered",
            kind: "",
            status: "offered",
            permitTypeName: "Kayak rack",
            reference: "2026-0011",
            waitlistPosition: 1,
            waitlistSize: 4,
          },
        ]),
      ),
    );
    renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });

    const needsBar = await screen.findByRole("region", { name: "Needs attention" });
    const header = screen.getByRole("banner", { name: "My account" });
    expect(needsBar.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(needsBar).toHaveTextContent("3 items need you");

    const items = within(needsBar).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("$50.00 due");
    expect(items[1]).toHaveTextContent("Kayak rack · Offered");
    expect(items[2]).toHaveTextContent("Mooring permit");

    const payLink = within(needsBar).getByRole("link", { name: "Pay $50.00" });
    expect(payLink).toHaveClass("bg-tideline-magenta");
    expect(payLink).toHaveAttribute("href", "/invoices/inv-1");
    expect(within(needsBar).getByRole("link", { name: "Reply" })).toHaveAttribute("href", "/permits/a-offered");
  });

  it("renders 390 px sticky header, Needs attention card, 44 px targets, and keyboard-navigable tabs without Logbook", async () => {
    setViewportWidth(390);
    server.use(
      http.get("*/api/v1/applications/mine", () =>
        HttpResponse.json([
          {
            id: "a-offered",
            kind: "",
            status: "offered",
            permitTypeName: "Kayak rack",
            reference: "2026-0011",
            waitlistPosition: 1,
            waitlistSize: 3,
          },
        ]),
      ),
    );
    const { user } = renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });

    const summaryBar = await screen.findByRole("banner", { name: "Person summary bar" });
    expect(within(summaryBar).getByRole("link", { name: "← Chart" })).toHaveClass("min-h-11");
    expect(within(summaryBar).getByText("$50.00")).toHaveClass("tideline-tabular", "text-tideline-magenta");

    const needsCard = screen.getByRole("region", { name: "Needs attention" });
    const payLink = within(needsCard).getByRole("link", { name: "Pay $50.00" });
    expect(payLink).toHaveClass("bg-tideline-magenta", "min-h-11");

    const header = screen.getByRole("banner", { name: "My account" });
    expect(within(header).getByRole("link", { name: "Message" })).toHaveClass("bg-tideline-magenta", "min-h-11");
    expect(within(header).getByRole("link", { name: "Edit my profile" })).toHaveClass("min-h-11");

    const tablist = screen.getByRole("tablist", { name: "Person sections" });
    const overviewTab = within(tablist).getByRole("tab", { name: "Overview" });
    const messagesTab = within(tablist).getByRole("tab", { name: "Messages" });
    const detailsTab = within(tablist).getByRole("tab", { name: "Details" });
    expect(overviewTab).toHaveAttribute("aria-selected", "true");
    expect(overviewTab).toHaveClass("min-h-11");
    expect(messagesTab).toHaveClass("min-h-11");
    expect(detailsTab).toHaveClass("min-h-11");

    overviewTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(messagesTab).toHaveAttribute("aria-selected", "true");
    expect(messagesTab).toHaveFocus();
    expect(screen.queryByRole("region", { name: "Logbook" })).toBeNull();
    expect(screen.getByRole("link", { name: /Write to/ })).toHaveAttribute("href", "/account/messages/office");

    await user.keyboard("{ArrowRight}");
    expect(detailsTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "Profile" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Vessels" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Insurance policies" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Documents" })).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("renders DocumentsBox on /account with deduplicated sources, blank missing dates, retry, and no /admin calls", async () => {
    let adminCalls = 0;
    let docCalls = 0;
    server.use(
      http.get("*/api/v1/admin/*", () => {
        adminCalls++;
        return HttpResponse.json([]);
      }),
      http.get("*/api/v1/documents/mine", () => {
        docCalls++;
        if (docCalls === 1) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }
        return HttpResponse.json([
          {
            id: "doc-person-1",
            filename: "residency_and_insurance_evidence_bundle_2026_long_filename.pdf",
            contentType: "application/pdf",
            sizeBytes: 32768,
            expiryDate: null,
            createdAt: "2026-10-08T12:00:00Z",
            finalizedAt: "2026-10-09T12:00:00Z",
            downloadUrl: "/provincetown/api/v1/documents/doc-person-1",
            sources: [
              { kind: "profile", label: "Profile: Proof of residency", recordId: null },
              { kind: "permit", label: "Permit DB-1", recordId: "p1" },
            ],
            insurancePolicy: {
              id: "pol-person-1",
              insuredName: "Jane Boater",
              provider: "Bay Mutual",
              policyNumber: "BM-77",
              effectiveDate: null,
              expiryDate: null,
            },
          },
        ]);
      }),
    );

    const { user } = renderWithProviders(<PersonPage mode="personal" />, {
      route: "/account",
      path: "/account",
    });

    const docsRegion = await screen.findByRole("region", { name: "Documents" });
    expect(await within(docsRegion).findByRole("alert")).toHaveTextContent(
      "Documents could not be loaded.",
    );
    await user.click(within(docsRegion).getByRole("button", { name: "Retry" }));

    const link = await within(docsRegion).findByRole("link", {
      name: "residency_and_insurance_evidence_bundle_2026_long_filename.pdf",
    });
    expect(link).toHaveAttribute(
      "href",
      "/provincetown/api/v1/documents/doc-person-1",
    );
    expect(link).toHaveClass("wrap-anywhere");
    expect(within(docsRegion).getByText("Profile: Proof of residency")).toBeInTheDocument();
    expect(within(docsRegion).getByText("DB-1")).toHaveClass("tideline-mono");
    expect(within(docsRegion).getByText("BM-77")).toHaveClass("tideline-mono");
    expect(within(docsRegion).queryByText("555-0101")).toBeNull();
    expect(within(docsRegion).queryByText(/\?|null|Invalid Date/)).toBeNull();
    expect(adminCalls).toBe(0);
    expect(docCalls).toBe(2);
  });

  it("mounts combined BillingBox and avoids $0.00 when /invoices/mine fails", async () => {
    let failInvoices = true;
    server.use(
      http.get("*/api/v1/invoices/mine", () =>
        failInvoices
          ? HttpResponse.json({ message: "Could not load your invoices." }, { status: 503 })
          : HttpResponse.json({
              invoices: [
                {
                  id: "inv-1",
                  reference: "2026-0001",
                  status: "open",
                  memo: "",
                  issuedAt: "2026-09-01T00:00:00Z",
                  totalCents: 5000,
                  balanceCents: 5000,
                  payments: [],
                },
              ],
            }),
      ),
    );

    const { user } = renderWithProviders(<PersonPage mode="personal" />, {
      route: "/account",
      path: "/account",
    });

    const billing = await screen.findByRole("region", { name: "Billing" });
    expect(screen.queryByRole("region", { name: "Invoices" })).toBeNull();
    expect(screen.queryByRole("region", { name: "On account" })).toBeNull();
    expect(within(billing).getByRole("alert")).toHaveTextContent("Could not load your invoices.");
    expect(within(billing).queryByText("$0.00")).toBeNull();

    const header = screen.getByRole("banner", { name: "My account" });
    expect(within(header).getByText("Unavailable")).toBeInTheDocument();
    expect(within(header).queryByText("$0.00 due")).toBeNull();

    failInvoices = false;
    await user.click(within(billing).getByRole("button", { name: "Retry" }));
    expect(await within(billing).findByRole("link", { name: "Pay $50.00" })).toHaveClass("bg-tideline-magenta");
    expect(within(billing).getByRole("link", { name: /Invoice 2026-0001/ })).toBeInTheDocument();
  });

  it("shows withdrawn applications in Expired without hiding records and retries failed permit reads inline", async () => {
    let failReads = true;
    server.use(
      http.get("*/api/v1/permits/mine", () =>
        failReads
          ? HttpResponse.json({ message: "Unavailable" }, { status: 503 })
          : HttpResponse.json([
              { id: "p1", permitTypeId: "t", permitTypeName: "Mooring permit", permitNumber: "M-114", status: "active", periodStart: "2026-04-01", periodEnd: "2026-10-31", conditional: false },
            ]),
      ),
      http.get("*/api/v1/applications/mine", () =>
        failReads
          ? HttpResponse.json({ message: "Unavailable" }, { status: 503 })
          : HttpResponse.json([
              { id: "a-wd", kind: "", status: "withdrawn", permitTypeName: "Kayak rack", reference: "2026-0008" },
            ]),
      ),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json({ balanceCents: 0, charges: [] })),
      http.get("*/api/v1/invoices/mine", () => HttpResponse.json({ invoices: [] })),
    );

    const { user } = renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    const box = await screen.findByRole("region", { name: "Permits & waitlists" });
    expect(within(box).getByRole("alert")).toHaveTextContent("Permits and waitlists could not be loaded.");
    expect(within(box).queryByText("No permits or applications yet.")).toBeNull();

    failReads = false;
    await user.click(within(box).getByRole("button", { name: "Try again" }));
    expect(await within(box).findByRole("link", { name: /Open Mooring permit M-114/ })).toBeInTheDocument();

    const permitTabs = within(box).getByRole("tablist", { name: "Permits and applications" });
    await user.click(within(permitTabs).getByRole("tab", { name: /Expired/ }));
    expect(within(box).getByRole("link", { name: /Open Kayak rack 2026-0008/ })).toHaveAttribute("href", "/permits/a-wd");
  });

  it("renders verified Manager/Associate role badges on /account VesselsBox with zero /admin/* requests and never Owner", async () => {
    const adminPaths: string[] = [];
    server.use(
      http.get("*/api/v1/vessels/mine", () =>
        HttpResponse.json([
          {
            id: "v1",
            vesselTypeId: "t",
            typeName: "Kayak",
            name: "Sea Otter",
            lengthFt: 12,
            commercial: false,
            fieldValues: { registration_number: "MA-12" },
            roles: [
              { role: "Manager", identityId: "ident-1", userId: null, displayName: "Jane Boater", email: "jane@x.test", verified: true },
              { role: "Associate", identityId: "ident-2", userId: null, displayName: "Co-skipper", email: "co@x.test", verified: true },
              { role: "Owner", identityId: "ident-3", userId: null, displayName: "Legacy", email: null, verified: true },
            ],
          },
        ]),
      ),
      http.all("*/api/v1/admin/*", ({ request }) => {
        adminPaths.push(new URL(request.url).pathname);
        return HttpResponse.json({ message: "Forbidden" }, { status: 403 });
      }),
    );

    renderWithProviders(<PersonPage mode="personal" />, { route: "/account", path: "/account" });
    const vesselsRegion = await screen.findByRole("region", { name: "Vessels" });
    expect(within(vesselsRegion).getByText("Manager")).toBeInTheDocument();
    expect(within(vesselsRegion).getByText("Associate")).toBeInTheDocument();
    expect(within(vesselsRegion).queryByText("Owner")).toBeNull();
    expect(within(vesselsRegion).queryByRole("button", { name: "+ Link tender" })).toBeNull();
    expect(adminPaths).toEqual([]);
  });

});

afterEach(() => {
  setViewportWidth(ORIGINAL_INNER_WIDTH);
  vi.restoreAllMocks();
});
