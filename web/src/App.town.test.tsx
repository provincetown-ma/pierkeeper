// web/src/App.town.test.tsx
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, MemoryRouter } from "react-router";
import { defaultTenant } from "./test/server";
import { basePath } from "./tenant/base";
import App from "./App";

// jsdom runs at http://localhost/provincetown/ (the town project in vitest.config.ts). The
// town comes from the first path segment, the API base is /provincetown/api/v1, and the
// brand is the town's.
describe("the app in a town", () => {
  afterEach(() => window.history.pushState({}, "", "/provincetown/"));

  it("mounts under the town's base path and reads the town's API", async () => {
    expect(basePath).toBe("/provincetown");
    window.history.pushState({}, "", "/provincetown/admin/harbor");
    render(
      <BrowserRouter basename={basePath}>
        <App />
      </BrowserRouter>,
    );
    // AdminHarbor's <h1> is "Manage harbor" (its page title is "Harbor settings").
    expect(await screen.findByRole("heading", { name: /manage harbor/i })).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe(defaultTenant.theme.primaryColor);
    // The page sets the title in an effect, so wait for it: a busy run can read it first.
    await waitFor(() => expect(document.title).toContain(defaultTenant.name));
  });

  it("renders admin navigation links under the base path", async () => {
    window.history.pushState({}, "", "/provincetown/admin/harbor");
    render(
      <BrowserRouter basename={basePath}>
        <App />
      </BrowserRouter>,
    );
    await screen.findByRole("heading", { name: /manage harbor/i });
    const links = await screen.findAllByRole("link", { name: /logbook/i });
    expect(links[0].getAttribute("href")).toBe("/provincetown/admin/activity");
  });
});

// In a town, the five sign-in pages are at the root. A town URL makes a document load to the
// root page and keeps its query. jsdom does not navigate, so the test captures assign.
describe("the sign-in pages in a town", () => {
  const realLocation = window.location;
  afterEach(() => {
    Object.defineProperty(window, "location", { value: realLocation, writable: true, configurable: true });
  });

  function renderAt(url: string) {
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { origin: realLocation.origin, href: realLocation.origin + url, pathname: url.split("?")[0], search: "", protocol: realLocation.protocol, host: realLocation.host, assign },
      writable: true,
      configurable: true,
    });
    render(
      <MemoryRouter basename={basePath} initialEntries={[url]}>
        <App />
      </MemoryRouter>,
    );
    return assign;
  }

  it("sends set-password to the root with the token and the town as next", async () => {
    const assign = renderAt("/provincetown/set-password?token=abc");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/set-password?token=abc&next=%2Fprovincetown%2F"));
  });

  it("puts the town in front of a next that names a page of the town", async () => {
    const assign = renderAt("/provincetown/login?next=%2Finvoices%2Finv-9");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/login?next=%2Fprovincetown%2Finvoices%2Finv-9"));
  });
});
