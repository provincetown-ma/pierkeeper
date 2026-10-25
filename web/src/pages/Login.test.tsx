import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw/http";
import userEvent from "@testing-library/user-event";
import Login from "./Login";
import Register from "./Register";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const API = "*/api/v1";

function mountLogin(initial: string) {
  // 200 with a JSON body — the openapi-fetch client parses the response, so a null body throws.
  server.use(http.post(`${API}/auth/login`, () => HttpResponse.json({})));
  return renderWithProviders(<></>, {
    route: initial,
    routes: [
      { path: "/login", element: <Login /> },
      { path: "/permits/:key", element: <div>PERMIT PAGE</div> },
      { path: "/", element: <div>HOME PAGE</div> },
    ],
  });
}

async function signIn() {
  // Providers render null until /tenant + /auth/me resolve — wait for the form first.
  await userEvent.type(await screen.findByLabelText(/email/i), "bo@x.test");
  await userEvent.type(screen.getByLabelText(/password/i), "supersecret12");
  await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
}

describe("Login post-sign-in redirect", () => {
  it("returns the user to ?next= after signing in (e.g. an email deep link)", async () => {
    mountLogin("/login?next=%2Fpermits%2FPV-1");
    await signIn();
    await waitFor(() => expect(screen.getByText("PERMIT PAGE")).toBeInTheDocument());
  });

  it("defaults to home when there is no next", async () => {
    mountLogin("/login");
    await signIn();
    await waitFor(() => expect(screen.getByText("HOME PAGE")).toBeInTheDocument());
  });

  it("ignores an unsafe (protocol-relative) next and goes home", async () => {
    mountLogin("/login?next=%2F%2Fevil.com");
    await signIn();
    await waitFor(() => expect(screen.getByText("HOME PAGE")).toBeInTheDocument());
  });
});

describe("Register navigation", () => {
  it("preserves ?next= on the footer sign-in link", async () => {
    renderWithProviders(<></>, {
      route: "/register?next=%2Finvoices%2Finv-9",
      routes: [{ path: "/register", element: <Register /> }],
    });

    expect(await screen.findByRole("link", { name: /^sign in$/i })).toHaveAttribute(
      "href",
      "/login?next=%2Finvoices%2Finv-9",
    );
  });
});
