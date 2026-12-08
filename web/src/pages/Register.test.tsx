import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import Register from "./Register";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { defaultMe, server } from "../test/server";
import { stubLocation } from "../test/stubLocation";

// An account belongs to no town. The form always shows and posts to the root API. With a next
// the person goes there. Without one the person lands by role, as at sign-in.
const ROOT = `${window.location.origin}/api/v1`;

function mountRegister(route: string) {
  return renderWithProviders(<></>, {
    route,
    routes: [
      { path: "/register", element: <Register /> },
      { path: "/", element: <div>HOME PAGE</div> },
    ],
  });
}

async function fillAndSubmit(name?: string) {
  if (name) await userEvent.type(await screen.findByLabelText(/name/i), name);
  await userEvent.type(await screen.findByLabelText(/email/i), "jane@example.test");
  await userEvent.type(screen.getByLabelText(/password/i), "supersecret12");
  await userEvent.click(screen.getByRole("button", { name: /create account/i }));
}

describe("Register at the root", () => {
  it("shows the form without a town and says nothing about a municipality", async () => {
    mountRegister("/register");
    const submit = await screen.findByRole("button", { name: /create account/i });
    expect(submit).toBeInTheDocument();
    expect(submit).toHaveClass("bg-tideline-magenta!");
    expect(screen.queryByText(/municipality/i)).not.toBeInTheDocument();
    expect(document.title).toMatch(/create account/i);
  });

  it("posts to the root API and goes to next when next is set", async () => {
    const { assign } = stubLocation();
    let body: unknown = null;
    server.use(
      http.post(`${ROOT}/auth/register`, async ({ request }) => {
        expect(request.headers.get("X-CSRF-Token")).toBe("test-csrf");
        body = await request.json();
        return HttpResponse.json(defaultMe);
      }),
    );
    mountRegister("/register?next=%2Fprovincetown%2F");

    await fillAndSubmit("Jane Doe");

    await waitFor(() => expect(assign).toHaveBeenCalledWith("/provincetown/"));
    expect(body).toEqual({ email: "jane@example.test", password: "supersecret12", displayName: "Jane Doe" });
  });

  it("lands by role when there is no next", async () => {
    server.use(
      http.post(`${ROOT}/auth/register`, () => HttpResponse.json(defaultMe)),
      http.get(`${ROOT}/auth/memberships`, () =>
        HttpResponse.json({ identity: { displayName: "Jane", email: "jane@example.test" }, municipalities: [], isPlatformAdmin: false })),
    );
    mountRegister("/register");

    await fillAndSubmit();

    expect(await screen.findByText("HOME PAGE")).toBeInTheDocument();
  });

  it("says that the account exists, and starts no session, when the email has an account", async () => {
    const { assign } = stubLocation();
    server.use(http.post(`${ROOT}/auth/register`, () => new HttpResponse(null, { status: 409 })));
    mountRegister("/register?next=%2Fprovincetown%2F");

    await fillAndSubmit();

    expect(await screen.findByText(/An account with that email already exists\./)).toBeInTheDocument();
    expect(screen.getByText(/Forgot \/ set password/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in instead" })).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });
});
