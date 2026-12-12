import { describe, it, expect, afterEach } from "vitest";
import { fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import ProvidersPage from "./ProvidersPage";
import DevicesPage from "./DevicesPage";
import { oneYearAfter, todayInMassachusetts } from "./shared";

const ORIGINAL_INNER_WIDTH = window.innerWidth;
function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: width });
  fireEvent(window, new Event("resize"));
}
afterEach(() => {
  setViewportWidth(ORIGINAL_INNER_WIDTH);
});

const API = `${window.location.origin}/api/v1`;
const AREL = "11111111-1111-1111-1111-111111111111";
const PETE = "22222222-2222-2222-2222-222222222222";
const arel = { ...defaultMe, email: "arel@x.test", realm: "platform", role: "", isPlatformAdmin: true };

const railway = {
  id: "p1", name: "Railway", purpose: "Hosting", dataShared: "All application data", certifications: "SOC 2 Type II",
  termsAccepted: false, termsNotes: "The DPA is not automatic.", incidentTerms: "Without undue delay.",
  actions: "Sign the DPA.", links: [{ label: "DPA", url: "https://railway.com/legal/dpa" }],
  reviewedOn: "2026-11-02", nextReviewOn: "2027-11-02",
};

describe("providers (AC 10)", () => {
  it("shows each provider with its terms, actions and links, and saves a review", async () => {
    let body: Record<string, unknown> | null = null;
    let rows = [railway];
    server.use(
      http.get(`${API}/admin/compliance/providers`, () => HttpResponse.json(rows)),
      http.put(`${API}/admin/compliance/providers/p1`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        rows = [{ ...railway, termsAccepted: true, actions: "" }];
        return HttpResponse.json(rows[0]);
      }),
    );
    const { user } = renderWithProviders(<ProvidersPage />, { route: "/console/compliance/providers", path: "/console/compliance/providers", apex: true });
    const card = (await screen.findByRole("heading", { name: "Railway" })).closest("li")!;
    expect(within(card).getByText("Action needed")).toBeInTheDocument();
    expect(within(card).getByText("Sign the DPA.")).toBeInTheDocument();
    expect(within(card).getByText("The DPA is not automatic.")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "DPA" })).toHaveAttribute("href", "https://railway.com/legal/dpa");
    expect(within(card).getByText(/next review by November 2, 2027/)).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: /Edit/ }));
    const form = screen.getByRole("form", { name: "Edit Railway" });
    await user.click(within(form).getByLabelText(/security terms are in place/));
    await user.clear(within(form).getByLabelText("Open actions (empty when there is none)"));
    await user.click(within(form).getByRole("button", { name: "Add a link" }));
    await user.type(within(form).getByLabelText("Link 2 label"), "SOC 3");
    await user.type(within(form).getByLabelText("Link 2 address"), "https://trust.railway.com/");
    await user.click(within(form).getByRole("button", { name: "Record the review" }));
    expect(await screen.findByText("Railway saved.")).toBeInTheDocument();
    const today = todayInMassachusetts();
    expect(body).toMatchObject({ termsAccepted: true, actions: "", reviewedOn: today, nextReviewOn: oneYearAfter(today),
      links: [{ label: "DPA", url: "https://railway.com/legal/dpa" }, { label: "SOC 3", url: "https://trust.railway.com/" }] });
    expect(await screen.findByText("Terms in place")).toBeInTheDocument();
  });

  it("adds a provider, drops an empty link, and shows the server's field error", async () => {
    let added: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API}/admin/compliance/providers`, () => HttpResponse.json([])),
      http.post(`${API}/admin/compliance/providers`, async ({ request }) => {
        added = (await request.json()) as Record<string, unknown>;
        if ((added.links as unknown[]).length > 0) return HttpResponse.json({ message: "Each link must be a full https:// address.", field: "links" }, { status: 400 });
        return HttpResponse.json({ ...railway, id: "p2", name: "Acme" });
      }),
    );
    const { user } = renderWithProviders(<ProvidersPage />, { route: "/console/compliance/providers", path: "/console/compliance/providers", apex: true });
    expect(await screen.findByText("No providers yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add a provider" }));
    const form = screen.getByRole("form", { name: "Add a provider" });
    await user.click(within(form).getByRole("button", { name: "Add the provider" }));
    expect(within(form).getByText("Enter the provider's name.")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Name/), "Acme");
    await user.click(within(form).getByRole("button", { name: "Add a link" }));
    await user.type(within(form).getByLabelText("Link 1 address"), "ftp://acme");
    await user.type(within(form).getByLabelText("Link 1 label"), "Terms");
    await user.click(within(form).getByRole("button", { name: "Add the provider" }));
    expect(await screen.findAllByText("Each link must be a full https:// address.")).not.toHaveLength(0);
    await user.click(within(form).getByRole("button", { name: "Remove link 1" }));
    await user.click(within(form).getByRole("button", { name: "Add a link" })); // an empty row is dropped
    await user.click(within(form).getByRole("button", { name: "Add the provider" }));
    expect(await screen.findByText("Provider added.")).toBeInTheDocument();
    expect(added).toMatchObject({ name: "Acme", links: [] });
  });

  it("closes the form on Cancel", async () => {
    server.use(http.get(`${API}/admin/compliance/providers`, () => HttpResponse.json([railway])));
    const { user } = renderWithProviders(<ProvidersPage />, { route: "/console/compliance/providers", path: "/console/compliance/providers", apex: true });
    await user.click(await screen.findByRole("button", { name: /Edit/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Edit Railway" })).not.toBeInTheDocument();
  });
});

describe("devices (AC 11)", () => {
  const mac = {
    id: "d1", ownerId: AREL, ownerName: "Arel English", ownerEmail: "arel@x.test", name: "Arel's Mac", operatingSystem: "macOS 26.5.1",
    diskEncrypted: true, automaticUpdates: true, firewallOn: false, malwareProtection: true,
    notes: "The macOS firewall is off.", checkedOn: "2026-11-02", nextCheckOn: "2027-11-02",
  };
  const program = { legalEntity: "X", legalConfirmedBy: "", legalNotes: "", backupContact: "", counselContact: "", municipalContacts: "", reviewQuestions: [], reviews: [],
    superUsers: [{ id: AREL, name: "Arel English", email: "arel@x.test" }, { id: PETE, name: "Pete Whinn", email: "pete@x.test" }] };

  it("shows a failed check as an action, and records a new check", async () => {
    let body: Record<string, unknown> | null = null;
    let rows = [mac];
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(arel)),
      http.get(`${API}/admin/compliance/program`, () => HttpResponse.json(program)),
      http.get(`${API}/admin/compliance/devices`, () => HttpResponse.json(rows)),
      http.put(`${API}/admin/compliance/devices/d1`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        rows = [{ ...mac, firewallOn: true }];
        return HttpResponse.json(rows[0]);
      }),
    );
    const { user } = renderWithProviders(<DevicesPage />, { route: "/console/compliance/devices", path: "/console/compliance/devices", apex: true });
    const card = (await screen.findByRole("heading", { name: "Arel's Mac" })).closest("li")!;
    expect(within(card).getByText("Action needed")).toBeInTheDocument();
    expect(within(card).getByText(/Not done: the firewall is on/)).toBeInTheDocument();
    expect(within(card).getByText("Checked November 2, 2026 · next check by November 2, 2027")).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: /Check again/ }));
    const form = screen.getByRole("form", { name: "Check Arel's Mac" });
    await user.click(within(form).getByLabelText(/The firewall is on/));
    await user.click(within(form).getByRole("button", { name: "Record the check" }));
    expect(await screen.findByText("Check recorded.")).toBeInTheDocument();
    const today = todayInMassachusetts();
    expect(body).toMatchObject({ ownerId: AREL, firewallOn: true, diskEncrypted: true, checkedOn: today, nextCheckOn: oneYearAfter(today) });
    expect(await screen.findByText("Passed")).toBeInTheDocument();
  });

  it("adds a computer for the signed-in super user by default", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(arel)),
      http.get(`${API}/admin/compliance/program`, () => HttpResponse.json(program)),
      http.get(`${API}/admin/compliance/devices`, () => HttpResponse.json([])),
      http.post(`${API}/admin/compliance/devices`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        if (!body.name || body.name === "taken") return HttpResponse.json({ message: "Choose an active super user.", field: "ownerId" }, { status: 400 });
        return HttpResponse.json({ ...mac, id: "d2", name: body.name });
      }),
    );
    const { user } = renderWithProviders(<DevicesPage />, { route: "/console/compliance/devices", path: "/console/compliance/devices", apex: true });
    expect(await screen.findByText("No computers recorded yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add a computer" }));
    const form = screen.getByRole("form", { name: "Add a computer" });
    expect(await within(form).findByDisplayValue("Arel English")).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Record the check" }));
    expect(within(form).getByText("Enter a name for the computer.")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Computer/), "taken");
    await user.click(within(form).getByRole("button", { name: "Record the check" }));
    expect(await screen.findAllByText("Choose an active super user.")).not.toHaveLength(0);
    await user.selectOptions(within(form).getByLabelText(/^Used by/), "");
    await user.click(within(form).getByRole("button", { name: "Record the check" }));
    expect(within(form).getAllByText("Choose the super user who uses this computer.")).not.toHaveLength(0);
    await user.selectOptions(within(form).getByLabelText(/^Used by/), PETE);
    await user.clear(within(form).getByLabelText(/^Computer/));
    await user.type(within(form).getByLabelText(/^Computer/), "Pete's laptop");
    await user.type(within(form).getByLabelText("Operating system (optional)"), "Windows 11");
    await user.type(within(form).getByLabelText("Notes (optional)"), "BitLocker on.");
    await user.click(within(form).getByLabelText(/Disk encryption is on/));
    await user.click(within(form).getByRole("button", { name: "Record the check" }));
    expect(await screen.findByText("Check recorded.")).toBeInTheDocument();
    expect(body).toMatchObject({ ownerId: PETE, name: "Pete's laptop", operatingSystem: "Windows 11", notes: "BitLocker on.", diskEncrypted: true, firewallOn: false });
  });

  it("removes a computer after a confirm, and Cancel closes the form", async () => {
    let rows = [mac];
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(arel)),
      http.get(`${API}/admin/compliance/program`, () => HttpResponse.json(program)),
      http.get(`${API}/admin/compliance/devices`, () => HttpResponse.json(rows)),
      http.delete(`${API}/admin/compliance/devices/d1`, () => {
        rows = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderWithProviders(<DevicesPage />, { route: "/console/compliance/devices", path: "/console/compliance/devices", apex: true });
    await user.click(await screen.findByRole("button", { name: /Check again/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Check Arel's Mac" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Check again/ }));
    await user.click(screen.getByRole("button", { name: "Remove this computer" }));
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    await user.click(screen.getByRole("button", { name: "Remove this computer" }));
    await user.click(screen.getByRole("button", { name: "Remove it" }));
    expect(await screen.findByText("Arel's Mac removed.")).toBeInTheDocument();
    expect(await screen.findByText("No computers recorded yet.")).toBeInTheDocument();
  });

  it("renders Providers and Devices with Tideline surfaces, StateGlyph pills, mono dates, and 1440 px / 390 px responsiveness", async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(arel)),
      http.get(`${API}/admin/compliance/program`, () => HttpResponse.json(program)),
      http.get(`${API}/admin/compliance/providers`, () => HttpResponse.json([
        railway,
        { ...railway, id: "p2", name: "Stripe", termsAccepted: true, actions: "" },
      ])),
      http.get(`${API}/admin/compliance/devices`, () => HttpResponse.json([
        mac,
        { ...mac, id: "d2", name: "Pete's Mac", ownerName: "Pete Whinn", firewallOn: true },
      ])),
    );

    for (const width of [1440, 390]) {
      setViewportWidth(width);
      const prov = renderWithProviders(<ProvidersPage />, { route: "/console/compliance/providers", path: "/console/compliance/providers", apex: true });
      expect(await screen.findByRole("heading", { name: "Railway" })).toBeInTheDocument();
      expect(prov.container.querySelector(".tideline-surface.tideline-type")).not.toBeNull();
      expect(prov.container.querySelector('svg[data-state="asked_for"][data-shape="halo-dot"]')).not.toBeNull();
      expect(prov.container.querySelector('svg[data-state="held"][data-shape="dot"]')).not.toBeNull();
      expect(screen.getByRole("button", { name: "Add a provider" })).toHaveClass("bg-tideline-magenta!");
      prov.unmount();

      const dev = renderWithProviders(<DevicesPage />, { route: "/console/compliance/devices", path: "/console/compliance/devices", apex: true });
      expect(await screen.findByRole("heading", { name: "Arel's Mac" })).toBeInTheDocument();
      expect(dev.container.querySelector(".tideline-surface.tideline-type")).not.toBeNull();
      expect(dev.container.querySelector('svg[data-state="asked_for"][data-shape="halo-dot"]')).not.toBeNull();
      expect(dev.container.querySelector('svg[data-state="held"][data-shape="dot"]')).not.toBeNull();
      expect(screen.getByRole("button", { name: "Add a computer" })).toHaveClass("bg-tideline-magenta!");
      expect(screen.getAllByText("macOS 26.5.1")[0]).toHaveClass("tideline-mono");
      dev.unmount();
    }
  });
});
