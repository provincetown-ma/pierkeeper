import { describe, it, expect, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ContextShell } from "./tenant/ContextShell";
import App from "./App";

// An address that no route matches shows "Page not found" inside the navigation of its
// area, not an empty page. jsdom runs at http://localhost/provincetown/ (the town project).
function openAt(path: string) {
  window.history.pushState({}, "", `/provincetown${path}`);
  render(
    <ContextShell>
      <App />
    </ContextShell>,
  );
}

describe("an address that no route matches", () => {
  afterEach(() => window.history.pushState({}, "", "/provincetown/"));

  it("shows the not-found page with a link to the home page", async () => {
    openAt("/no-such-page");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/provincetown");
    expect(screen.queryByRole("link", { name: "Go to the console" })).toBeNull();
    await waitFor(() => expect(document.title).toMatch(/^Page not found/));
  });

  it("links to the console from an unknown console address", async () => {
    openAt("/console/no-such-page");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the console" })).toHaveAttribute("href", "/provincetown/console");
  });

  it("does not show on a page that exists", async () => {
    openAt("/console/harbor");
    expect(await screen.findByRole("heading", { name: /manage harbor/i })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();
  });
});
