import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router";
import type { StripeConnectInstance } from "@stripe/connect-js/pure";
import { server, defaultMe, defaultTenant } from "../test/server";
import { ContextShell } from "./ContextShell";
import { switchContext } from "./context";
import { TenantThemeProvider, useTenant } from "./TenantThemeProvider";
import { AuthProvider, useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";

// Runs in the "town" Vitest project: jsdom starts at /provincetown/. These tests use the real
// BrowserRouter of the installed React Router, because the switch depends on it: the router
// must read window.location again on popstate. setup.ts puts the start path back after each
// test.
const ORIGIN = window.location.origin;

const gloucester = { slug: "gloucester", name: "Gloucester Harbor", theme: { primaryColor: "#b91c1c" } };
const gloucesterMe = { ...defaultMe, id: "00000000-0000-0000-0000-000000000002", role: "user" };
const rootMe = { ...defaultMe, id: "00000000-0000-0000-0000-000000000003", role: "", isPlatformAdmin: true };

// A fake Stripe Connect instance: only logout is called.
const connect = { logout: vi.fn(() => Promise.resolve()) };

function Probe() {
  const { pathname } = useLocation();
  const tenant = useTenant();
  const { me, loading, retainConnectInstance } = useAuth();
  const flash = useFlash();
  return (
    <div>
      <p data-testid="path">{pathname}</p>
      <p data-testid="town">{tenant?.name ?? "no town"}</p>
      <p data-testid="role">{loading ? "loading" : me ? `role:${me.role}` : "signed out"}</p>
      <button onClick={() => flash.info("Kept")}>flash</button>
      <button onClick={() => retainConnectInstance(connect as unknown as StripeConnectInstance)}>connect</button>
      <button onClick={() => switchContext("/gloucester/apply")}>to gloucester</button>
      <button onClick={() => switchContext("/towns")}>to root</button>
      <button onClick={() => switchContext("/provincetown/available")}>same town</button>
    </div>
  );
}

function renderShell() {
  render(
    <ContextShell>
      <TenantThemeProvider>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </TenantThemeProvider>
    </ContextShell>,
  );
  return userEvent.setup();
}

// jsdom's location.assign and location.replace cannot be spied on. This proxy keeps the real
// location (so the router reads the real path) and records assign and replace.
let realLocation: Location | null = null;
function spyLocation() {
  const real = window.location;
  realLocation = real;
  const assign = vi.fn();
  const replace = vi.fn();
  const proxy = new Proxy(real, {
    get(target, prop) {
      if (prop === "assign") return assign;
      if (prop === "replace") return replace;
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  Object.defineProperty(window, "location", { value: proxy, writable: true, configurable: true });
  return { assign, replace };
}

const calls = { town: 0, gloucester: 0, root: 0 };

beforeEach(() => {
  calls.town = calls.gloucester = calls.root = 0;
  connect.logout.mockClear();
  server.use(
    http.get(`${ORIGIN}/provincetown/api/v1/auth/me`, () => {
      calls.town++;
      return HttpResponse.json(defaultMe);
    }),
    http.get(`${ORIGIN}/gloucester/api/v1/tenant`, () => HttpResponse.json(gloucester)),
    http.get(`${ORIGIN}/gloucester/api/v1/auth/me`, () => {
      calls.gloucester++;
      return HttpResponse.json(gloucesterMe);
    }),
    http.get(`${ORIGIN}/api/v1/auth/me`, () => {
      calls.root++;
      return HttpResponse.json(rootMe);
    }),
  );
});

afterEach(() => {
  cleanup();
  if (realLocation) {
    Object.defineProperty(window, "location", { value: realLocation, writable: true, configurable: true });
    realLocation = null;
  }
  vi.restoreAllMocks();
});

async function inProvincetown() {
  await waitFor(() => expect(screen.getByTestId("town")).toHaveTextContent(defaultTenant.name));
  await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("role:admin"));
}

async function inGloucester() {
  await waitFor(() => expect(screen.getByTestId("town")).toHaveTextContent("Gloucester Harbor"));
  await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("role:user"));
}

describe("ContextShell and switchContext", () => {
  it("switches town with no document load", async () => {
    const { assign, replace } = spyLocation();
    const user = renderShell();
    await inProvincetown();
    expect(screen.getByTestId("path")).toHaveTextContent("/");

    await user.click(screen.getByRole("button", { name: "to gloucester" }));
    await inGloucester();
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe("#b91c1c");
    expect(window.location.pathname).toBe("/gloucester/apply");
    expect(screen.getByTestId("path")).toHaveTextContent("/apply");
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("reads /auth/me for the new town once", async () => {
    const user = renderShell();
    await inProvincetown();
    await user.click(screen.getByRole("button", { name: "to gloucester" }));
    await inGloucester();
    expect(calls.gloucester).toBe(1);
  });

  it("keeps a flash across a switch", async () => {
    const user = renderShell();
    await inProvincetown();
    await user.click(screen.getByRole("button", { name: "flash" }));
    expect(screen.getByText("Kept")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "to gloucester" }));
    await inGloucester();
    expect(screen.getByText("Kept")).toBeInTheDocument();
  });

  it("resets the brand and the town at the root", async () => {
    const user = renderShell();
    await inProvincetown();
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe(defaultTenant.theme.primaryColor);
    await user.click(screen.getByRole("button", { name: "to root" }));
    await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("role:"));
    await waitFor(() => expect(calls.root).toBe(1));
    expect(screen.getByTestId("town")).toHaveTextContent("no town");
    expect(screen.getByTestId("path")).toHaveTextContent("/towns");
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe("");
  });

  it("goes Back and Forward across towns", async () => {
    const user = renderShell();
    await inProvincetown();
    await user.click(screen.getByRole("button", { name: "to gloucester" }));
    await inGloucester();

    act(() => window.history.back());
    await inProvincetown();
    await waitFor(() => expect(window.location.pathname).toBe("/provincetown/"));
    expect(screen.getByTestId("path")).toHaveTextContent("/");

    act(() => window.history.forward());
    await inGloucester();
    expect(window.location.pathname).toBe("/gloucester/apply");
    expect(screen.getByTestId("path")).toHaveTextContent("/apply");
  });

  it("reports no error when the old router sees the new path", async () => {
    const error = vi.spyOn(console, "error");
    const user = renderShell();
    await inProvincetown();
    await user.click(screen.getByRole("button", { name: "to gloucester" }));
    await inGloucester();
    expect(error).not.toHaveBeenCalled();
  });

  it("moves inside the same town with the router only", async () => {
    const user = renderShell();
    await inProvincetown();
    expect(calls.town).toBe(1);
    await user.click(screen.getByRole("button", { name: "same town" }));
    await waitFor(() => expect(screen.getByTestId("path")).toHaveTextContent("/available"));
    expect(window.location.pathname).toBe("/provincetown/available");
    // The providers did not remount: no second /auth/me.
    expect(calls.town).toBe(1);
    expect(screen.getByTestId("role")).toHaveTextContent("role:admin");
  });

  it("ends the Stripe Connect sessions of the old town", async () => {
    const user = renderShell();
    await inProvincetown();
    await user.click(screen.getByRole("button", { name: "connect" }));
    expect(connect.logout).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "to gloucester" }));
    await inGloucester();
    expect(connect.logout).toHaveBeenCalledTimes(1);
  });
});
