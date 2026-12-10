import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import MfaReset from "./MfaReset";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

describe("MfaReset", () => {
  it("confirms a valid reset token and displays the 24-hour waiting period", async () => {
    server.use(
      http.post("*/api/v1/auth/mfa/reset/confirm", () =>
        HttpResponse.json({ resetPendingUntil: "2026-12-10T20:00:00Z" }),
      ),
    );
    renderWithProviders(<></>, {
      route: "/mfa-reset?token=valid-tok",
      routes: [{ path: "/mfa-reset", element: <MfaReset /> }],
    });
    expect(await screen.findByText(/24-hour waiting period has started/i)).toBeInTheDocument();
  });

  it("shows an error when the token is missing or invalid", async () => {
    server.use(
      http.post("*/api/v1/auth/mfa/reset/confirm", () =>
        HttpResponse.json({ message: "This reset link is invalid or has expired." }, { status: 400 }),
      ),
    );
    renderWithProviders(<></>, {
      route: "/mfa-reset",
      routes: [{ path: "/mfa-reset", element: <MfaReset /> }],
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid or has expired/i);
  });
});
