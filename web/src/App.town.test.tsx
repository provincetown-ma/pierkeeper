// web/src/App.town.test.tsx
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { defaultTenant } from "./test/server";
import { stubLocation } from "./test/stubLocation";
import { currentBasePath } from "./tenant/context";
import { ContextShell } from "./tenant/ContextShell";
import { FlashProvider } from "./flash/FlashProvider";
import App from "./App";

// jsdom runs at http://localhost/provincetown/ (the town project in vitest.config.ts). The
// town comes from the first path segment, the API base is /provincetown/api/v1, and the
// brand is the town's. The app renders in ContextShell, as in main.tsx.
describe("the app in a town", () => {
  afterEach(() => window.history.pushState({}, "", "/provincetown/"));

  it("mounts under the town's base path and reads the town's API", async () => {
    expect(currentBasePath()).toBe("/provincetown");
    window.history.pushState({}, "", "/provincetown/console/harbor");
    render(
      <ContextShell>
        <App />
      </ContextShell>,
    );
    // AdminHarbor's <h1> is "Manage harbor" (its page title is "Harbor settings").
    expect(await screen.findByRole("heading", { name: /manage harbor/i })).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe(defaultTenant.theme.primaryColor);
    // The page sets the title in an effect, so wait for it: a busy run can read it first.
    await waitFor(() => expect(document.title).toContain(defaultTenant.name));
  });

  it("renders admin navigation links under the base path", async () => {
    window.history.pushState({}, "", "/provincetown/console/harbor");
    render(
      <ContextShell>
        <App />
      </ContextShell>,
    );
    await screen.findByRole("heading", { name: /manage harbor/i });
    const links = await screen.findAllByRole("link", { name: /logbook/i });
    expect(links[0].getAttribute("href")).toBe("/provincetown/console/activity");
  });
});

// In a town, the five sign-in pages are at the root. A town URL moves to the root page and keeps
// its query (LeaveFor, with the history entry replaced). These cases have no ContextShell, so
// switchContext falls back to a document load: jsdom does not navigate, so the test captures
// replace. The move without a load is in tenant/ContextShell.moves.test.tsx. The test gives App
// the FlashProvider that the shell holds.
describe("the sign-in pages in a town", () => {
  function renderAt(url: string) {
    const { replace } = stubLocation({ href: window.location.origin + url, pathname: url.split("?")[0], search: "" });
    render(
      <FlashProvider>
        <MemoryRouter basename={currentBasePath()} initialEntries={[url]}>
          <App />
        </MemoryRouter>
      </FlashProvider>,
    );
    return replace;
  }

  it("sends set-password to the root with the token and the town as next", async () => {
    const replace = renderAt("/provincetown/set-password?token=abc");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/set-password?token=abc&next=%2Fprovincetown%2F"));
  });

  it("puts the town in front of a next that names a page of the town", async () => {
    const replace = renderAt("/provincetown/login?next=%2Finvoices%2Finv-9");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?next=%2Fprovincetown%2Finvoices%2Finv-9"));
  });
});
