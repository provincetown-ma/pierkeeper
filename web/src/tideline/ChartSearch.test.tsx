import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ChartSearch } from "./ChartSearch";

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

describe("ChartSearch", () => {
  it("filters towns by name, municipality, state, slug, and name-state, and selects on click", () => {
    const onSelectTown = vi.fn();
    render(<ChartSearch towns={TOWNS} onSelectTown={onSelectTown} />);

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    expect(input).toHaveAttribute("placeholder", "Search a harbor, town, or mooring");

    fireEvent.change(input, { target: { value: "ME" } });
    const listbox = screen.getByRole("listbox", { name: "Matching harbors and towns" });
    expect(within(listbox).getByRole("option", { name: /Camden/i })).toBeInTheDocument();
    expect(within(listbox).queryByRole("option", { name: /Truro/i })).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Truro, MA" } });
    expect(screen.getByRole("option", { name: /Truro/i })).toHaveTextContent("Listed harbor");

    fireEvent.change(input, { target: { value: "Provincetown Harbor" } });
    const ptownOption = screen.getByRole("option", { name: /Provincetown/i });
    expect(ptownOption).toHaveTextContent("Runs on PierKeeper");
    fireEvent.click(ptownOption);

    expect(onSelectTown).toHaveBeenCalledWith(TOWNS.features[0]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("sorts prefix matches and active PierKeeper towns first and caps at 12 results", () => {
    const many: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", id: "1", geometry: { type: "Point", coordinates: [0, 0] }, properties: { geoid: "1", name: "New Harbor", state: "ME" } },
        { type: "Feature", id: "2", geometry: { type: "Point", coordinates: [0, 0] }, properties: { geoid: "2", name: "Harborville", state: "MA" } },
        { type: "Feature", id: "3", geometry: { type: "Point", coordinates: [0, 0] }, properties: { geoid: "3", name: "Harborport", state: "MA", slug: "harborport" } },
        ...Array.from({ length: 12 }, (_, idx) => ({
          type: "Feature" as const,
          id: `extra-${idx}`,
          geometry: { type: "Point" as const, coordinates: [0, 0] },
          properties: { geoid: `extra-${idx}`, name: `Harbor ${String(idx).padStart(2, "0")}`, state: "ME" },
        })),
      ],
    };
    render(<ChartSearch towns={many} onSelectTown={vi.fn()} />);

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.change(input, { target: { value: "Harbor" } });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(12);
    expect(options[0]).toHaveTextContent("Harborport");
    expect(options[1]).toHaveTextContent("Harbor 00");
  });

  it("supports keyboard navigation, Escape, and outside pointer dismissal", () => {
    const onSelectTown = vi.fn();
    render(
      <div>
        <ChartSearch towns={TOWNS} onSelectTown={onSelectTown} />
        <button type="button">Outside</button>
      </div>,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.change(input, { target: { value: "MA" } });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[1]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectTown).toHaveBeenCalledWith(TOWNS.features[1]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Camden" } });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows empty-match text and labels hidden towns", () => {
    render(
      <ChartSearch
        towns={{
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              id: "2500170605",
              geometry: { type: "Point", coordinates: [-70.05, 41.99] },
              properties: { geoid: "2500170605", name: "Truro", state: "MA", hidden: true },
            },
          ],
        }}
        onSelectTown={vi.fn()}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.change(input, { target: { value: "Atlantis" } });
    expect(screen.getByText("No harbors or towns match that search.")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Truro" } });
    expect(screen.getByRole("option", { name: /Truro/i })).toHaveTextContent("Hidden");
  });
});
