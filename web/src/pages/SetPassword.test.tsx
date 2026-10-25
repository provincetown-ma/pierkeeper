import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw/http";
import SetPassword from "./SetPassword";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

describe("SetPassword", () => {
  it("a welcome link signs the person in and opens the page it names (their invoice)", async () => {
    let loggedIn: unknown = null;
    server.use(
      loggedOutMeHandler,
      http.post("*/api/v1/auth/set-password", () => new HttpResponse(null, { status: 204 })),
      http.post("*/api/v1/auth/login", async ({ request }) => {
        loggedIn = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    const { user } = renderWithProviders(<></>, {
      route: "/set-password?token=t1&email=pat%40x.test&next=%2Finvoices%2Finv-9",
      routes: [
        { path: "/set-password", element: <SetPassword /> },
        { path: "/invoices/:id", element: <h1>Invoice page</h1> },
      ],
    });
    await user.type(await screen.findByLabelText("New password"), "supersecret12");
    await user.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByRole("heading", { name: "Invoice page" })).toBeInTheDocument();
    expect(loggedIn).toEqual({ email: "pat@x.test", password: "supersecret12" });
  });

  it("a plain reset link still goes to sign-in", async () => {
    server.use(loggedOutMeHandler, http.post("*/api/v1/auth/set-password", () => new HttpResponse(null, { status: 204 })));
    const { user } = renderWithProviders(<></>, {
      route: "/set-password?token=t2",
      routes: [
        { path: "/set-password", element: <SetPassword /> },
        { path: "/login", element: <h1>Sign-in page</h1> },
      ],
    });
    await user.type(await screen.findByLabelText("New password"), "supersecret12");
    await user.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByRole("heading", { name: "Sign-in page" })).toBeInTheDocument();
  });
});
