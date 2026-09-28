import { describe, it, expect } from "vitest";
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
      screen.getByRole("heading", { name: "Every request, in view." }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Example records · No live municipal data"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Harbor map/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: /Payments/ }));
    expect(
      screen.getByRole("heading", { name: "A clear record of every payment." }),
    ).toBeInTheDocument();
    expect(screen.getByText("HM–1042")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Harbor map/ }));
    expect(
      screen.getByRole("img", { name: /Illustrative harbor chart/ }),
    ).toBeInTheDocument();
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
