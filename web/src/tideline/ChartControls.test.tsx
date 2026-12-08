import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { ChartControls, NEW_ENGLAND_REGIONS, type ChartControlsProps } from "./ChartControls";

const TOWNS: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      id: "2500155500",
      geometry: { type: "Point", coordinates: [-70.18, 42.05] },
      properties: {
        geoid: "2500155500",
        name: "Provincetown",
        municipality: "Provincetown Harbor",
        state: "MA",
        slug: "provincetown",
      },
    },
    {
      type: "Feature",
      id: "2500170605",
      geometry: { type: "Point", coordinates: [-70.05, 41.99] },
      properties: {
        geoid: "2500170605",
        name: "Truro",
        state: "MA",
      },
    },
    {
      type: "Feature",
      id: "2301309830",
      geometry: { type: "Point", coordinates: [-69.06, 44.21] },
      properties: {
        geoid: "2301309830",
        name: "Camden",
        municipality: "Camden Harbor",
        state: "ME",
        slug: "camden",
      },
    },
  ],
};

function renderControls(overrides: Partial<ChartControlsProps> = {}) {
  const props: ChartControlsProps = {
    towns: TOWNS,
    onSelectTown: vi.fn(),
    onSelectRegion: vi.fn(),
    ...overrides,
  };
  const utils = render(
    <MemoryRouter>
      <ChartControls {...props} />
    </MemoryRouter>,
  );
  return { ...utils, props };
}

describe("ChartControls", () => {
  it("renders the intro panel, region chips, and list of municipalities link", () => {
    const { props } = renderControls();

    expect(screen.getByRole("heading", { name: "Towns of New England" })).toBeInTheDocument();
    expect(screen.getByText("Municipal harbors and moorings across New England")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "List of municipalities" })).toHaveAttribute("href", "/towns");

    for (const region of NEW_ENGLAND_REGIONS) {
      const chip = screen.getByRole("button", { name: region.label });
      fireEvent.click(chip);
      expect(props.onSelectRegion).toHaveBeenCalledWith(region);
    }
    expect(props.onSelectRegion).toHaveBeenCalledTimes(NEW_ENGLAND_REGIONS.length);
  });

  it("collapses and expands the intro panel", () => {
    renderControls();
    const toggle = screen.getByRole("button", { name: "Hide region overview" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Show region overview" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Municipal harbors and moorings across New England")).not.toBeInTheDocument();
  });

  it("shows an inline alert when town loading fails", () => {
    renderControls({ towns: null, failed: true });
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the towns.");
  });

  it("filters towns by name, municipality, state, and slug, and calls onSelectTown when clicked", () => {
    const { props } = renderControls();
    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    expect(input).toHaveAttribute("placeholder", "Search a harbor, town, or mooring");

    // Search by state.
    fireEvent.change(input, { target: { value: "ME" } });
    const listbox = screen.getByRole("listbox", { name: "Matching harbors and towns" });
    expect(within(listbox).getByRole("option", { name: /Camden/i })).toBeInTheDocument();
    expect(within(listbox).queryByRole("option", { name: /Truro/i })).not.toBeInTheDocument();

    // Search by municipality.
    fireEvent.change(input, { target: { value: "Provincetown Harbor" } });
    const ptownOption = screen.getByRole("option", { name: /Provincetown/i });
    expect(ptownOption).toHaveTextContent("Runs on PierKeeper");
    fireEvent.click(ptownOption);

    expect(props.onSelectTown).toHaveBeenCalledWith(TOWNS.features[0]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("supports keyboard navigation through matching towns", () => {
    const { props } = renderControls();
    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });

    fireEvent.change(input, { target: { value: "MA" } });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[1]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onSelectTown).toHaveBeenCalledWith(TOWNS.features[1]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    // Escape closes the dropdown without selecting.
    fireEvent.change(input, { target: { value: "Camden" } });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows a message when no towns match the search", () => {
    renderControls();
    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.change(input, { target: { value: "Atlantis" } });
    expect(screen.getByText("No harbors or towns match that search.")).toBeInTheDocument();
  });

  it("toggles the top-right Sign in link with showSignIn", () => {
    const { rerender } = renderControls({ showSignIn: false });
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ChartControls
          towns={TOWNS}
          onSelectTown={vi.fn()}
          onSelectRegion={vi.fn()}
          showSignIn
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("omits the floating chart legend and hides the intro panel when a town is selected", () => {
    const { rerender } = renderControls();
    expect(screen.queryByRole("region", { name: "Chart legend" })).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ChartControls
          towns={TOWNS}
          onSelectTown={vi.fn()}
          onSelectRegion={vi.fn()}
          selectedTown="provincetown"
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("region", { name: "Chart legend" })).not.toBeInTheDocument();
    // Intro panel hides automatically when a town is selected.
    expect(screen.queryByRole("heading", { name: "Towns of New England" })).not.toBeInTheDocument();
  });

  it("renders bottomLeftSlot in the bottom-left container", () => {
    renderControls({
      bottomLeftSlot: <a href="/">About PierKeeper</a>,
    });
    const link = screen.getByRole("link", { name: "About PierKeeper" });
    expect(link.parentElement).toHaveClass("bottom-6", "left-4");
  });

  it("labels hidden towns in the search dropdown", () => {
    renderControls({
      towns: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "2500170605",
            geometry: { type: "Point", coordinates: [-70.05, 41.99] },
            properties: { geoid: "2500170605", name: "Truro", state: "MA", hidden: true },
          },
        ],
      },
    });
    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.change(input, { target: { value: "Truro" } });
    const option = screen.getByRole("option", { name: /Truro/i });
    expect(option).toHaveTextContent("Hidden");
  });
});
