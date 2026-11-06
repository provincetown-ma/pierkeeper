// web/src/App.town.test.tsx
import { describe, it, expect, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router";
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
    expect(document.title).toContain(defaultTenant.name);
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
