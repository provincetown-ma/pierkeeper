import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw/http";
import ChooseMunicipality from "./ChooseMunicipality";
import type { MembershipList } from "../auth/AuthProvider";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const PTOWN = "11111111-1111-1111-1111-111111111111";
const GLOU = "22222222-2222-2222-2222-222222222222";

function membershipsHandler(body: MembershipList) {
  return http.get("*/api/v1/auth/memberships", () => HttpResponse.json(body));
}

let assignMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // jsdom doesn't implement navigation; capture the handoff redirect target instead.
  assignMock = vi.fn();
  Object.defineProperty(window, "location", {
    value: { protocol: "http:", port: "5173", assign: assignMock },
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ChooseMunicipality", () => {
  it("renders a card per municipality (plus a super-admin card) and hands off on click", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Sam Boater", email: "sam@x.test" },
        municipalities: [
          { tenantId: PTOWN, slug: "ptown", name: "Provincetown", role: "user", host: "provincetown.localhost" },
          { tenantId: GLOU, slug: "glou", name: "Gloucester", role: "admin", host: "gloucester.localhost" },
        ],
        isPlatformAdmin: true,
      }),
      http.post("*/api/v1/auth/handoff", () =>
        HttpResponse.json({ host: "provincetown.localhost", token: "TOK123" }),
      ),
    );

    const { user } = renderWithProviders(<ChooseMunicipality />, { apex: true });

    await waitFor(() => expect(screen.getByText("Provincetown")).toBeInTheDocument());
    expect(screen.getByText("Gloucester")).toBeInTheDocument();
    // The super-admin gets the platform console as a destination card.
    expect(screen.getByText("Platform console")).toBeInTheDocument();
    expect(screen.getByText(/Signed in as Sam Boater/)).toBeInTheDocument();

    await user.click(screen.getByText("Provincetown"));
    await waitFor(() => expect(assignMock).toHaveBeenCalledTimes(1));
    expect(assignMock).toHaveBeenCalledWith(
      "http://provincetown.localhost:5173/api/v1/auth/accept?token=TOK123",
    );
  });

  it("auto-hands-off when there is a single destination (no chooser UI)", async () => {
    server.use(
      membershipsHandler({
        identity: { displayName: "Solo", email: "solo@x.test" },
        municipalities: [
          { tenantId: PTOWN, slug: "ptown", name: "Provincetown", role: "user", host: "provincetown.localhost" },
        ],
        isPlatformAdmin: false,
      }),
      http.post("*/api/v1/auth/handoff", () =>
        HttpResponse.json({ host: "provincetown.localhost", token: "SOLO1" }),
      ),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    await waitFor(() => expect(assignMock).toHaveBeenCalledTimes(1));
    expect(assignMock).toHaveBeenCalledWith(
      "http://provincetown.localhost:5173/api/v1/auth/accept?token=SOLO1",
    );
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
        HttpResponse.json([{ name: "Provincetown", host: "provincetown.localhost" }]),
      ),
    );

    renderWithProviders(<ChooseMunicipality />, { apex: true });

    await waitFor(() =>
      expect(screen.getByText(/not a member of any harbor yet/i)).toBeInTheDocument(),
    );
    expect(screen.getByText("Provincetown")).toBeInTheDocument();
    expect(assignMock).not.toHaveBeenCalled();
  });
});
