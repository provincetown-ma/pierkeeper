import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import Register from "./Register";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { defaultMe, server } from "../test/server";
import { stubLocation } from "../test/stubLocation";

// The sign-in pages are only at the root. A town's /register sends the visitor to the root
// with ?next=/<slug>/..., and an account belongs to a town, so the form must post to the API of
// the town named in next. At the root the server has no town and refuses the request.
const ROOT = `${window.location.origin}/api/v1`;
const TOWN = `${window.location.origin}/provincetown/api/v1`;

function mountRegister(route: string) {
  return renderWithProviders(<></>, {
    route,
    routes: [
      { path: "/register", element: <Register /> },
      { path: "/", element: <div>CHOOSER PAGE</div> },
    ],
  });
}

describe("Register at the root", () => {
  it("creates the account in the town named in next, then goes to that town", async () => {
    const { assign } = stubLocation();
    const hits: string[] = [];
    let body: unknown = null;
    server.use(
      http.post(`${ROOT}/auth/register`, () => {
        hits.push("root");
        return HttpResponse.json({ message: "Create an account on your municipality's website." }, { status: 400 });
      }),
      http.post(`${TOWN}/auth/register`, async ({ request }) => {
        hits.push("town");
        expect(request.headers.get("X-CSRF-Token")).toBe("test-csrf");
        body = await request.json();
        return HttpResponse.json(defaultMe);
      }),
    );
    mountRegister("/register?next=%2Fprovincetown%2F");

    await userEvent.type(await screen.findByLabelText(/name/i), "Jane Doe");
    await userEvent.type(screen.getByLabelText(/email/i), "jane@example.test");
    await userEvent.type(screen.getByLabelText(/password/i), "supersecret12");
    await userEvent.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith("/provincetown/"));
    expect(hits).toEqual(["town"]);
    expect(body).toEqual({ email: "jane@example.test", password: "supersecret12", displayName: "Jane Doe" });
  });

  it("says that the account exists, and starts no session, when the email has an account", async () => {
    const { assign } = stubLocation();
    server.use(http.post(`${TOWN}/auth/register`, () => new HttpResponse(null, { status: 409 })));
    mountRegister("/register?next=%2Fprovincetown%2F");

    await userEvent.type(await screen.findByLabelText(/email/i), "owner@example.test");
    await userEvent.type(screen.getByLabelText(/password/i), "supersecret12");
    await userEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByText(/An account with that email already exists\./)).toBeInTheDocument();
    expect(screen.getByText(/Forgot \/ set password/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in instead" })).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows no form without a town, and links to the list of municipalities", async () => {
    mountRegister("/register");

    const link = await screen.findByRole("link", { name: /choose your municipality/i });
    expect(link).toHaveAttribute("href", "/");
    expect(screen.queryByRole("button", { name: /create account/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(document.title).toMatch(/create account/i);

    await userEvent.click(link);
    expect(await screen.findByText("CHOOSER PAGE")).toBeInTheDocument();
  });
});
