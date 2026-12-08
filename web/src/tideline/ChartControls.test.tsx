import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { ChartControls, NEW_ENGLAND_REGIONS, type ChartControlsProps } from "./ChartControls";
import { TIDELINE_COLORS } from "./tokens";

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

  it("renders legend marks for active PierKeeper towns, listed harbors, and optional selected town", () => {
    const { rerender } = renderControls();
    const legend = screen.getByRole("region", { name: "Chart legend" });

    expect(within(legend).getByText("Runs on PierKeeper")).toBeInTheDocument();
    expect(within(legend).getByText("Listed harbor")).toBeInTheDocument();
    expect(within(legend).queryByText("Selected")).not.toBeInTheDocument();

    const activeMark = within(legend).getByText("Runs on PierKeeper").previousElementSibling as HTMLElement;
    const listedMark = within(legend).getByText("Listed harbor").previousElementSibling as HTMLElement;
    expect(activeMark.style.backgroundColor).toBe("rgb(13, 27, 30)");
    expect(listedMark.style.backgroundColor).toBe("rgb(251, 252, 251)");
    expect(listedMark.style.borderColor).toBe("rgb(63, 81, 87)");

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
    const updatedLegend = screen.getByRole("region", { name: "Chart legend" });
    expect(within(updatedLegend).getByText("Selected")).toBeInTheDocument();
    const selectedMark = within(updatedLegend).getByText("Selected").previousElementSibling as HTMLElement;
    expect(selectedMark.style.backgroundColor).toBe("rgb(200, 25, 124)");
    expect(TIDELINE_COLORS.magenta).toBe("#C8197C");
    // Intro panel hides automatically when a town is selected.
    expect(screen.queryByRole("heading", { name: "Towns of New England" })).not.toBeInTheDocument();
  });

  it("renders bottomLeftSlot inside the same bottom-left container as Chart legend", () => {
    renderControls({
      bottomLeftSlot: <a href="/">About PierKeeper</a>,
    });
    const legend = screen.getByRole("region", { name: "Chart legend" });
    const link = screen.getByRole("link", { name: "About PierKeeper" });
    expect(link.parentElement).toBe(legend.parentElement);
    expect(legend.parentElement).toHaveClass("bottom-6", "left-4");
  });
});
