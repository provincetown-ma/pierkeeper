import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { ChartControls, type ChartControlsProps } from "./ChartControls";

function renderControls(overrides: Partial<ChartControlsProps> = {}) {
  return render(
    <MemoryRouter>
      <ChartControls {...overrides} />
    </MemoryRouter>,
  );
}

describe("ChartControls", () => {
  it("renders nothing when no error or bottomLeftSlot is present", () => {
    const { container } = renderControls();
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("heading", { name: "Towns of New England" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "List of municipalities" })).not.toBeInTheDocument();
  });

  it("shows an inline alert below the floating bar when town loading fails", () => {
    renderControls({ failed: true });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Could not load the towns. Reload the page to try again.");
    expect(alert).toHaveClass("top-20", "left-3", "tideline-glass-place");
  });

  it("renders bottomLeftSlot in the bottom-left container", () => {
    renderControls({
      bottomLeftSlot: <a href="/">About PierKeeper</a>,
    });
    const link = screen.getByRole("link", { name: "About PierKeeper" });
    expect(link.parentElement).toHaveClass("bottom-6", "left-4");
  });
});
