import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import ChooseMunicipality from "./ChooseMunicipality";
import type { MembershipList } from "../auth/AuthProvider";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";
import { stubLocation } from "../test/stubLocation";

const PTOWN = "11111111-1111-1111-1111-111111111111";
const GLOU = "22222222-2222-2222-2222-222222222222";

function membershipsHandler(body: MembershipList) {
  return http.get("*/api/v1/auth/memberships", () => HttpResponse.json(body));
}

let assignMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // jsdom does not navigate. Capture the target of the redirect instead.
  assignMock = stubLocation().assign;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const noWords = () => expect(screen.queryByText(/boater|platform admin|member/i)).toBeNull();

describe("ChooseMunicipality", () => {
  it("lists a town with an admin grant, labelled Admin, and a town with activity, with no label", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Sam", email: "sam@x.test" },
        municipalities: [
          { tenantId: PTOWN, slug: "ptown", name: "Provincetown", role: "user", hasActivity: true },
          { tenantId: GLOU, slug: "glou", name: "Gloucester", role: "admin", hasActivity: false },
        ],
        isPlatformAdmin: false,
      }),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    expect(await screen.findByRole("link", { name: /Provincetown/ })).toHaveAttribute("href", "/ptown");
    expect(screen.getByRole("link", { name: /Gloucester/ })).toHaveAttribute("href", "/glou");
    expect(screen.getByRole("link", { name: /Gloucester/ })).toHaveTextContent("Admin");
    expect(screen.getByRole("link", { name: /Provincetown/ })).not.toHaveTextContent("Admin");
    expect(screen.getByText(/Signed in as Sam/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /all towns/i })).toHaveAttribute("href", "/");
    noWords();
    expect(assignMock).not.toHaveBeenCalled();
  });

  it("does not list a town with no grant and no activity", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Sam", email: "sam@x.test" },
        municipalities: [
          { tenantId: PTOWN, slug: "ptown", name: "Provincetown", role: "user", hasActivity: true },
          { tenantId: GLOU, slug: "glou", name: "Gloucester", role: "user", hasActivity: false },
        ],
        isPlatformAdmin: false,
      }),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    expect(await screen.findByRole("link", { name: /Provincetown/ })).toBeInTheDocument();
    expect(screen.queryByText("Gloucester")).toBeNull();
  });

  it("shows the map link and the towns when the person has no town to list", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "New Person", email: "new@x.test" },
        municipalities: [{ tenantId: GLOU, slug: "glou", name: "Gloucester", role: "user", hasActivity: false }],
        isPlatformAdmin: false,
      }),
      http.get("*/api/v1/auth/known-municipalities", () =>
        HttpResponse.json([{ name: "Provincetown", slug: "provincetown" }]),
      ),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    expect(await screen.findByText(/pick a town to see its harbor/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Provincetown/ })).toHaveAttribute("href", "/provincetown");
    expect(screen.getByRole("link", { name: /all towns/i })).toHaveAttribute("href", "/");
    expect(screen.queryByText("Gloucester")).toBeNull();
    noWords();
    expect(assignMock).not.toHaveBeenCalled();
  });
});

describe("ChooseMunicipality for a super user", () => {
  it("shows only the console row and the map link when there is no grant and no activity", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Ada Admin", email: "ada@x.test" },
        municipalities: [{ tenantId: GLOU, slug: "glou", name: "Gloucester", role: "user", hasActivity: false }],
        isPlatformAdmin: true,
      }),
      http.get("*/api/v1/auth/known-municipalities", () => HttpResponse.json([{ name: "Provincetown Harbor", slug: "provincetown" }])),
    );

    renderWithProviders(<ChooseMunicipality />, {
      apex: true,
      route: "/towns",
      routes: [
        { path: "/towns", element: <ChooseMunicipality /> },
        { path: "/console/municipalities", element: <h1>Console</h1> },
      ],
    });

    expect(await screen.findByText("Platform console")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /all towns/i })).toHaveAttribute("href", "/");
    expect(screen.queryByText("Provincetown Harbor")).toBeNull();
    expect(screen.queryByText("Gloucester")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Console" })).toBeNull();
    noWords();
    expect(assignMock).not.toHaveBeenCalled();
  });

  it("lists the town of a grant once, labelled Admin, next to the console row", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Ada Admin", email: "ada@x.test" },
        municipalities: [{ tenantId: PTOWN, slug: "provincetown", name: "Provincetown Harbor", role: "admin", hasActivity: false }],
        isPlatformAdmin: true,
      }),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    expect(await screen.findByText("Platform console")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: /Provincetown Harbor/ });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Admin");
    noWords();
  });
});
