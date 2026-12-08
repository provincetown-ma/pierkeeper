import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/renderWithProviders";
import { TaskShell } from "./TaskShell";

describe("TaskShell", () => {
  it("renders Depth 2 frosted glass layout, chart backdrop, step eyebrow, heading, and children", () => {
    const { container } = render(
      <MemoryRouter>
        <TaskShell
          title="Request a mooring"
          subtitle="Pick a permit and mooring spot."
          step={2}
          totalSteps={3}
          stepLabel="Pick a mooring or spot"
        >
          <p>Task body content</p>
        </TaskShell>
      </MemoryRouter>,
    );

    const main = container.querySelector("main");
    expect(main).toHaveClass("tideline-surface", "tideline-type");

    const backdrop = screen.getByTestId("tideline-chart-backdrop");
    expect(backdrop).toHaveAttribute("aria-hidden", "true");

    const veil = container.querySelector(".tideline-veil-task");
    expect(veil).toBeInTheDocument();
    expect(veil).toHaveAttribute("aria-hidden", "true");

    const card = container.querySelector(".tideline-glass-task");
    expect(card).toBeInTheDocument();
    expect(card).toHaveClass(
      "max-w-2xl",
      "rounded-2xl",
      "border-tideline-line",
      "p-6",
      "sm:p-8",
    );

    expect(screen.getByText("PierKeeper")).toBeInTheDocument();

    const eyebrow = screen.getByText("Step 2 of 3 · Pick a mooring or spot");
    expect(eyebrow).toHaveClass(
      "tideline-tabular",
      "text-tideline-magenta",
      "font-medium",
    );

    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Request a mooring",
    });
    expect(heading).toHaveClass(
      "text-tideline-abyss",
      "text-2xl",
      "font-semibold",
    );

    const subtitle = screen.getByText("Pick a permit and mooring spot.");
    expect(subtitle).toHaveClass("text-tideline-slate");

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Task body content")).toBeInTheDocument();

    const progressContainer = card?.querySelector("header > div[aria-hidden='true']");
    expect(progressContainer).toBeInTheDocument();
    const segments = progressContainer?.querySelectorAll("span") ?? [];
    expect(segments).toHaveLength(3);
    expect(segments[0]).toHaveClass("bg-tideline-magenta");
    expect(segments[1]).toHaveClass("bg-tideline-magenta");
    expect(segments[2]).toHaveClass("bg-tideline-line");
  });

  it("renders optional back link with default and custom labels", () => {
    const { rerender } = render(
      <MemoryRouter>
        <TaskShell
          title="Apply for a permit"
          step={1}
          totalSteps={3}
          stepLabel="Pick a permit"
          backTo="/"
        >
          <div>Body</div>
        </TaskShell>
      </MemoryRouter>,
    );

    const defaultLink = screen.getByRole("link", { name: "← Back to harbor" });
    expect(defaultLink).toHaveAttribute("href", "/");
    expect(defaultLink).toHaveClass("min-h-11", "text-tideline-slate");

    rerender(
      <MemoryRouter>
        <TaskShell
          title="Apply for a permit"
          step={1}
          totalSteps={3}
          stepLabel="Pick a permit"
          backTo="/provincetown"
          backLabel="Back to Provincetown"
        >
          <div>Body</div>
        </TaskShell>
      </MemoryRouter>,
    );

    const customLink = screen.getByRole("link", {
      name: "← Back to Provincetown",
    });
    expect(customLink).toHaveAttribute("href", "/provincetown");
  });

  it("uses the tenant municipality name on PierKeeperMark inside a tenant context", async () => {
    renderWithProviders(
      <TaskShell
        title="Apply for a permit"
        step={1}
        totalSteps={3}
        stepLabel="Pick a permit"
      >
        <div>Body</div>
      </TaskShell>,
    );

    expect(await screen.findByText("Provincetown Harbor")).toBeInTheDocument();
  });
});
