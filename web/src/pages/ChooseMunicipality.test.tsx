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

describe("ChooseMunicipality", () => {
  it("renders a link per municipality (plus a super-admin card)", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Sam Boater", email: "sam@x.test" },
        municipalities: [
          { tenantId: PTOWN, slug: "ptown", name: "Provincetown", role: "user" },
          { tenantId: GLOU, slug: "glou", name: "Gloucester", role: "admin" },
        ],
        isPlatformAdmin: true,
      }),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    await waitFor(() => expect(screen.getByText("Provincetown")).toBeInTheDocument());
    expect(screen.getByText("Gloucester")).toBeInTheDocument();
    // The super-admin gets the platform console as a destination card.
    expect(screen.getByText("Platform console")).toBeInTheDocument();
    expect(screen.getByText(/Signed in as Sam Boater/)).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /Provincetown/ })).toHaveAttribute("href", "/ptown");
    expect(screen.getByRole("link", { name: /Gloucester/ })).toHaveAttribute("href", "/glou");
    expect(assignMock).not.toHaveBeenCalled();
  });

  it("goes straight to the town when there is a single destination (no chooser UI)", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Solo", email: "solo@x.test" },
        municipalities: [
          { tenantId: PTOWN, slug: "ptown", name: "Provincetown", role: "user" },
        ],
        isPlatformAdmin: false,
      }),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    await waitFor(() => expect(assignMock).toHaveBeenCalledTimes(1));
    expect(assignMock).toHaveBeenCalledWith("/ptown");
    // No chooser heading is rendered for the seamless single-destination case.
    expect(screen.queryByText("Choose a municipality")).not.toBeInTheDocument();
  });

  it("shows the public directory when the identity belongs to no municipality", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "New Person", email: "new@x.test" },
        municipalities: [],
        isPlatformAdmin: false,
      }),
      http.get("*/api/v1/auth/known-municipalities", () =>
        HttpResponse.json([{ name: "Provincetown", slug: "provincetown" }]),
      ),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    await waitFor(() =>
      expect(screen.getByText(/not a member of any harbor yet/i)).toBeInTheDocument(),
    );
    expect(screen.getByRole("link", { name: /Provincetown/ })).toHaveAttribute("href", "/provincetown");
    expect(assignMock).not.toHaveBeenCalled();
  });
});
