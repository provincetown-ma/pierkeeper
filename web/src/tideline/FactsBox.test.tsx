import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { FactsBox } from "./FactsBox";

describe("FactsBox", () => {
  it("renders photo, title, summary, facts, contact links, Tideline StateGlyphs, and an optional chart", () => {
    render(
      <MemoryRouter>
        <FactsBox
          ariaLabel="Mooring overview"
          title="M-114"
          subtitle="MacMillan Pier · Swing mooring"
          summary="Assigned for 2026 season"
          photo={<div role="img" aria-label="Buoy photo for M-114" />}
          photoAction={<button type="button">Add photo</button>}
          facts={[
            { key: "depth", label: "Depth at MLLW:", value: "12.4 ft", tabular: true },
            { key: "rated", label: "Rated to:", value: "36 ft", mono: true },
          ]}
          contacts={[
            { key: "holder", label: "Holder", text: "Maria Costa", kind: "link", to: "/console/users/u1" },
            { key: "email", text: "maria@example.test", kind: "email" },
            { key: "phone", text: "(508) 555-0142", kind: "phone", href: "tel:+15085550142" },
          ]}
          statusGlyphs={[
            { key: "tenure", state: "held", label: "Assigned" },
            { key: "inspect", state: "lapses_soon", label: "Inspection due" },
          ]}
          chart={<div data-testid="mini-chart">Harbor chart</div>}
        />
      </MemoryRouter>,
    );

    const banner = screen.getByRole("banner", { name: "Mooring overview" });
    expect(within(banner).getByRole("heading", { level: 1, name: "M-114" })).toBeInTheDocument();
    expect(within(banner).getByRole("img", { name: "Buoy photo for M-114" })).toBeInTheDocument();
    expect(within(banner).getByRole("button", { name: "Add photo" })).toBeInTheDocument();
    expect(within(banner).getByText("MacMillan Pier · Swing mooring")).toBeInTheDocument();
    expect(within(banner).getByText("Assigned for 2026 season")).toBeInTheDocument();
    expect(within(banner).getByText("12.4 ft")).toHaveClass("tideline-tabular");
    expect(within(banner).getByText("36 ft")).toHaveClass("tideline-mono");

    expect(within(banner).getByRole("link", { name: "Maria Costa" })).toHaveAttribute(
      "href",
      "/console/users/u1",
    );
    expect(within(banner).getByRole("link", { name: "maria@example.test" })).toHaveAttribute(
      "href",
      "mailto:maria@example.test",
    );
    expect(within(banner).getByRole("link", { name: "(508) 555-0142" })).toHaveAttribute(
      "href",
      "tel:+15085550142",
    );

    expect(within(banner).getByText("Assigned")).toBeVisible();
    expect(within(banner).getByText("Inspection due")).toBeVisible();
    expect(banner.querySelector('svg[data-state="held"][data-shape="dot"]')).toBeInTheDocument();
    expect(
      banner.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]'),
    ).toBeInTheDocument();

    expect(within(banner).getByTestId("mini-chart")).toBeInTheDocument();
  });

  it("omits the chart container when no chart is supplied", () => {
    const { container } = render(
      <MemoryRouter>
        <FactsBox ariaLabel="Vessel overview" title="Sea Breeze" />
      </MemoryRouter>,
    );
    expect(container.querySelector('[data-facts-chart="true"]')).toBeNull();
  });

  it("renders loading, empty, and inline retry states cleanly", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    const { rerender } = render(
      <MemoryRouter>
        <FactsBox
          ariaLabel="Vessel overview"
          status="loading"
          title="Vessel"
          loadingMessage="Loading vessel facts…"
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("region", { name: "Vessel overview" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Loading vessel facts…");

    rerender(
      <MemoryRouter>
        <FactsBox
          ariaLabel="Vessel overview"
          status="empty"
          title="Vessel"
          emptyMessage="We could not find this vessel."
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("We could not find this vessel.")).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <FactsBox
          ariaLabel="Vessel overview"
          status="error"
          title="Vessel"
          errorMessage="Vessel details could not be loaded."
          retryLabel="Try again"
          onRetry={onRetry}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Vessel details could not be loaded.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders chart-level loading and inline retry states", async () => {
    const user = userEvent.setup();
    const onRetryChart = vi.fn();

    const { rerender } = render(
      <MemoryRouter>
        <FactsBox
          ariaLabel="Mooring overview"
          title="M-114"
          chartStatus="loading"
          chartLoadingMessage="Loading harbor chart…"
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading harbor chart…");

    rerender(
      <MemoryRouter>
        <FactsBox
          ariaLabel="Mooring overview"
          title="M-114"
          chartStatus="error"
          chartErrorMessage="Map preview unavailable."
          onRetryChart={onRetryChart}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Map preview unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry chart" }));
    expect(onRetryChart).toHaveBeenCalledTimes(1);
  });
});
