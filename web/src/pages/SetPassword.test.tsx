import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import SetPassword from "./SetPassword";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";
import { stubLocation } from "../test/stubLocation";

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

  it("a welcome link to a town replaces the used link in the history", async () => {
    // The town is outside the root router, so the page makes a document load. It replaces the
    // set-password page, so Back does not return to a used token.
    const { assign, replace } = stubLocation();
    server.use(
      loggedOutMeHandler,
      http.post("*/api/v1/auth/set-password", () => new HttpResponse(null, { status: 204 })),
      http.post("*/api/v1/auth/login", () => HttpResponse.json({ ok: true })),
    );
    const { user } = renderWithProviders(<></>, {
      route: "/set-password?token=t3&email=pat%40x.test&next=%2Fprovincetown%2F",
      routes: [{ path: "/set-password", element: <SetPassword /> }],
    });
    await user.type(await screen.findByLabelText("New password"), "supersecret12");
    await user.click(screen.getByRole("button", { name: "Set password" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/provincetown/"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows a Tideline error notice when the token is missing and styles the submit button in magenta", async () => {
    server.use(loggedOutMeHandler);
    renderWithProviders(<SetPassword />, {
      route: "/set-password",
      path: "/set-password",
    });

    const notice = await screen.findByText("Missing token. Use the link from your email.");
    expect(notice).toHaveClass("bg-tideline-paper", "border-l-tideline-magenta", "text-tideline-magenta");
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute("href", "/reset");

    renderWithProviders(<SetPassword />, {
      route: "/set-password?token=t4",
      path: "/set-password",
    });
    expect(await screen.findByRole("button", { name: "Set password" })).toHaveClass("bg-tideline-magenta!");
  });
});
