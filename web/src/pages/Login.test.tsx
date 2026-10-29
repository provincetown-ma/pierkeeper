import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import Login from "./Login";
import Register from "./Register";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { defaultMe } from "../test/server";
import { useAuth } from "../auth/AuthProvider";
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


const testUsers = [
  { identityId: "00000000-0000-0000-0000-000000000011", email: "member@example.test", displayName: "Same name", group: "member" },
  { identityId: "00000000-0000-0000-0000-000000000012", email: "admin@example.test", displayName: "Same name", group: "admin" },
  { identityId: "00000000-0000-0000-0000-000000000013", email: "platform@example.test", displayName: "Platform reviewer", group: "platformAdmin" },
];

function IdentityPage() {
  const { me } = useAuth();
  return <div>Signed in: {me?.email}</div>;
}

function mountPicker(unlocked = true, next = "/permits/PV-1") {
  server.use(
    http.get(`${API}/auth/test-login`, () => HttpResponse.json({ enabled: true, unlocked })),
    http.get(`${API}/auth/test-login/users`, () => HttpResponse.json(testUsers)),
  );
  renderWithProviders(<></>, {
    route: `/login?next=${encodeURIComponent(next)}`,
    routes: [
      { path: "/login", element: <Login /> },
      { path: "/permits/:key", element: <IdentityPage /> },
      { path: "/", element: <div>HOME PAGE</div> },
    ],
  });
}

describe("Test-user picker", () => {
  it("gates account loading and unlocks with CSRF before showing role groups", async () => {
    let listed = 0;
    let submitted = "";
    mountPicker(false);
    server.use(
      http.get(`${API}/auth/test-login/users`, () => { listed++; return HttpResponse.json(testUsers); }),
      http.post(`${API}/auth/test-login/unlock`, async ({ request }) => {
        expect(request.headers.get("X-CSRF-Token")).toBe("test-csrf");
        submitted = (await request.json() as { accessCode: string }).accessCode;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const input = await screen.findByLabelText("Reviewer access code");
    expect(listed).toBe(0);
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
    await userEvent.type(input, "synthetic-reviewer-code-for-web-tests");
    await userEvent.click(screen.getByRole("button", { name: "Unlock test users" }));
    expect(await screen.findByRole("region", { name: "Members" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Admins" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Platform admins" })).toBeInTheDocument();
    expect(submitted).toBe("synthetic-reviewer-code-for-web-tests");
    expect(screen.getByText("member@example.test")).toBeInTheDocument();
    expect(screen.getByText("admin@example.test")).toBeInTheDocument();
    expect(document.querySelector("form form")).toBeNull();
  });

  it("refreshes the selected identity and returns to the safe deep link", async () => {
    mountPicker();
    server.use(http.post(`${API}/auth/test-login/select`, async ({ request }) => {
      expect(await request.json()).toEqual({ identityId: testUsers[0].identityId });
      expect(request.headers.get("X-CSRF-Token")).toBe("test-csrf");
      server.use(http.get(`${API}/auth/me`, () => HttpResponse.json({ ...defaultMe, id: testUsers[0].identityId, email: testUsers[0].email, role: "user" })));
      return HttpResponse.json({ ...defaultMe, email: testUsers[0].email });
    }));
    await userEvent.click(await screen.findByRole("button", { name: "Sign in as Same name (member@example.test)" }));
    expect(await screen.findByText("Signed in: member@example.test")).toBeInTheDocument();
  });

  it.each(["//evil.example", "https://evil.example/path"])("rejects unsafe next %s", async (next) => {
    mountPicker(true, next);
    server.use(http.post(`${API}/auth/test-login/select`, () => HttpResponse.json(defaultMe)));
    await userEvent.click(await screen.findByRole("button", { name: "Sign in as Platform reviewer (platform@example.test)" }));
    expect(await screen.findByText("HOME PAGE")).toBeInTheDocument();
  });

  it("keeps normal login and account flows available", async () => {
    mountPicker(false);
    await userEvent.click(await screen.findByRole("button", { name: "Use email and password" }));
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Forgot / set password" })).toHaveAttribute("href", "/reset");
    expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/register?next=%2Fpermits%2FPV-1");
    await userEvent.click(screen.getByRole("button", { name: "Use test sign-in" }));
    expect(await screen.findByLabelText("Reviewer access code")).toBeInTheDocument();
  });

  it("shows empty and recoverable loading errors", async () => {
    mountPicker();
    server.use(http.get(`${API}/auth/test-login/users`, () => new HttpResponse(null, { status: 500 })));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load test users");
    server.use(http.get(`${API}/auth/test-login/users`, () => HttpResponse.json([])));
    await userEvent.click(screen.getByRole("button", { name: "Retry loading users" }));
    expect(await screen.findByText("No eligible test users are available on this site.")).toBeInTheDocument();
  });

  it("protects repeated selections and recovers after a refused selection", async () => {
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    mountPicker();
    server.use(http.post(`${API}/auth/test-login/select`, async () => {
      calls++;
      await pending;
      return new HttpResponse(null, { status: 403 });
    }));
    const button = await screen.findByRole("button", { name: "Sign in as Same name (member@example.test)" });
    await userEvent.dblClick(button);
    expect(calls).toBe(1);
    expect(button).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign in as Same name (admin@example.test)" })).toBeDisabled();
    release();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not sign in as this user");
    expect(screen.getByLabelText("Reviewer access code")).toBeInTheDocument();
  });

  it("recovers from a rejected reviewer code", async () => {
    mountPicker(false);
    server.use(http.post(`${API}/auth/test-login/unlock`, () => new HttpResponse(null, { status: 429 })));
    await userEvent.type(await screen.findByLabelText("Reviewer access code"), "synthetic-reviewer-code-for-web-tests");
    await userEvent.click(screen.getByRole("button", { name: "Unlock test users" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts");
    expect(screen.getByLabelText("Reviewer access code")).toHaveValue("");
  });

  it("fetches a fresh CSRF token when retrying a refused unlock", async () => {
    let tokens = 0;
    let attempts = 0;
    mountPicker(false);
    server.use(
      http.get(`${API}/auth/csrf`, () => HttpResponse.json({ token: `csrf-${++tokens}` })),
      http.post(`${API}/auth/test-login/unlock`, ({ request }) => {
        attempts++;
        expect(request.headers.get("X-CSRF-Token")).toBe(`csrf-${attempts}`);
        return new HttpResponse(null, { status: attempts === 1 ? 403 : 204 });
      }),
    );
    await userEvent.type(await screen.findByLabelText("Reviewer access code"), "synthetic-reviewer-code-for-web-tests");
    await userEvent.click(screen.getByRole("button", { name: "Unlock test users" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Reviewer access refused");
    await userEvent.type(screen.getByLabelText("Reviewer access code"), "synthetic-reviewer-code-for-web-tests");
    await userEvent.click(screen.getByRole("button", { name: "Unlock test users" }));
    expect(await screen.findByRole("region", { name: "Members" })).toBeInTheDocument();
    expect(tokens).toBe(2);
  });

  it("preserves credential sign-in when availability loading fails", async () => {
    server.use(http.get(`${API}/auth/test-login`, () => new HttpResponse(null, { status: 500 })));
    mountLogin("/login");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not check test sign-in");
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    server.use(http.get(`${API}/auth/test-login`, () => HttpResponse.json({ enabled: true, unlocked: false })));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("Reviewer access code")).toBeInTheDocument();
  });
});
