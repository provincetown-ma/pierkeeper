import { describe, it, expect, vi } from "vitest";

// The landing page asks for the one map after the first paint; MapLibre cannot run in jsdom.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

import Landing from "./Landing";
import { renderWithProviders, screen } from "../test/renderWithProviders";

describe("Landing", () => {
  it("lets a visitor explore the product views without entering the app", async () => {
    const { user } = renderWithProviders(<Landing />, { apex: true });
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "A clearer view.",
    );
    expect(screen.getByRole("button", { name: /Harbor map/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /Applications/ }));
    expect(
      screen.getByRole("img", {
        name: /PierKeeper Permits & applications page/,
      }),
    ).toHaveAttribute("src", "/product/applications.jpg");
    expect(screen.getByRole("button", { name: /Harbor map/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: /Payments/ }));
    expect(
      screen.getByRole("img", { name: /PierKeeper Payments tab/ }),
    ).toHaveAttribute("src", "/product/payments.jpg");
    expect(
      screen.getByRole("link", { name: /Open full-size payments/ }),
    ).toHaveAttribute("href", "/product/payments.jpg");
    await user.click(screen.getByRole("button", { name: /Harbor map/ }));
    expect(
      screen.getByRole("img", {
        name: /PierKeeper harbor map with municipal/,
      }),
    ).toHaveAttribute("src", "/product/harbor.jpg");
  });

  it("names the product PierKeeper and its owner Menantic Aviation LLC", async () => {
    renderWithProviders(<Landing />, { apex: true });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByRole("link", { name: "PierKeeper home" })).toBeInTheDocument();
    expect(
      screen.getByText(`© ${new Date().getFullYear()} Menantic Aviation LLC`),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Harbor ?Master/);
  });

  it("provides demo and sign-in links and expandable answers", async () => {
    const { user } = renderWithProviders(<Landing />, { apex: true });
    await screen.findByRole("heading", { level: 1 });
    for (const link of screen.getAllByRole("link", {
      name: /Request a demo/,
    })) {
      expect(link.getAttribute("href")).toMatch(
        /^mailto:inquiry@harbormaster.boats\?subject=/,
      );
    }
    for (const link of screen.getAllByRole("link", { name: /Sign in/ }))
      expect(link).toHaveAttribute("href", "/login");
    const question = screen.getByText("Where do online payments go?");
    await user.click(question);
    expect(question.closest("details")).toHaveAttribute("open");
    await user.click(question);
    expect(question.closest("details")).not.toHaveAttribute("open");
  });
});
