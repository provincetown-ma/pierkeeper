import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../test/server";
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
    const listbox = screen.getByRole("listbox", { name: "Matching towns, harbors, and moorings" });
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

  it("shows empty-match text and labels hidden towns", async () => {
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
    expect(screen.getByRole("status")).toHaveTextContent("Searching…");
    expect(await screen.findByText("No harbors, towns, or moorings match that search.")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Truro" } });
    expect(screen.getByRole("option", { name: /Truro/i })).toHaveTextContent("Hidden");
  });

  it("opens on focus and click for a visitor, lists active towns alphabetically, and hides listed-only towns", () => {
    const onSelectTown = vi.fn();
    const manyActive: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: [
        ...TOWNS.features,
        ...Array.from({ length: 14 }, (_, idx) => ({
          type: "Feature" as const,
          id: `active-${idx}`,
          geometry: { type: "Point" as const, coordinates: [-70, 42] },
          properties: {
            geoid: `active-${idx}`,
            name: `Active Harbor ${String(idx).padStart(2, "0")}`,
            state: "MA",
            slug: `active-harbor-${idx}`,
          },
        })),
      ],
    };

    render(<ChartSearch towns={manyActive} onSelectTown={onSelectTown} />);

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.focus(input);
    const listbox = screen.getByRole("listbox", { name: "Your towns and active harbors" });
    expect(within(listbox).queryByRole("group", { name: "Your towns" })).not.toBeInTheDocument();

    const activeGroup = within(listbox).getByRole("group", { name: "Active on PierKeeper" });
    const options = within(activeGroup).getAllByRole("option");
    expect(options).toHaveLength(16);
    expect(options[0]).toHaveTextContent("Active Harbor 00");
    expect(options[14]).toHaveTextContent("Camden");
    expect(options[15]).toHaveTextContent("Provincetown");
    expect(within(listbox).queryByRole("option", { name: /Truro/i })).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.click(input);
    expect(screen.getByRole("listbox", { name: "Your towns and active harbors" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /Camden/i }));
    expect(onSelectTown).toHaveBeenCalledWith(TOWNS.features[2]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows customer activity towns under Your towns without Admin and avoids duplicates", () => {
    render(
      <ChartSearch
        towns={TOWNS}
        memberships={[
          { slug: "provincetown", name: "Provincetown Harbor", role: "user", hasActivity: true },
          { slug: "camden", name: "Camden Harbor", role: "user", hasActivity: false },
        ]}
        onSelectTown={vi.fn()}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.focus(input);

    const yourGroup = screen.getByRole("group", { name: "Your towns" });
    const yourOptions = within(yourGroup).getAllByRole("option");
    expect(yourOptions).toHaveLength(1);
    expect(yourOptions[0]).toHaveTextContent("Provincetown");
    expect(yourOptions[0]).not.toHaveTextContent("Admin");

    const activeGroup = screen.getByRole("group", { name: "Active on PierKeeper" });
    const activeOptions = within(activeGroup).getAllByRole("option");
    expect(activeOptions).toHaveLength(1);
    expect(activeOptions[0]).toHaveTextContent("Camden");
    expect(within(activeGroup).queryByRole("option", { name: /Provincetown/i })).not.toBeInTheDocument();
  });

  it("shows Admin badges for multi-Authority admins and creates fallback rows when a town is missing from chart data", () => {
    const onSelectTown = vi.fn();
    render(
      <ChartSearch
        towns={TOWNS}
        memberships={[
          { slug: "provincetown", name: "Provincetown Harbor", role: "user", hasActivity: true },
          { slug: "provincetown", name: "Provincetown Harbor", role: "admin", hasActivity: false },
          { slug: "wellfleet", name: "Wellfleet Harbor", role: "admin", hasActivity: false },
          { slug: "camden", name: "Camden Harbor", role: "user", hasActivity: true },
        ]}
        onSelectTown={onSelectTown}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.focus(input);

    const yourGroup = screen.getByRole("group", { name: "Your towns" });
    const yourOptions = within(yourGroup).getAllByRole("option");
    expect(yourOptions).toHaveLength(3);
    expect(yourOptions[0]).toHaveTextContent("Camden");
    expect(yourOptions[0]).not.toHaveTextContent("Admin");
    expect(yourOptions[1]).toHaveTextContent("Provincetown");
    expect(yourOptions[1]).toHaveTextContent("Admin");
    expect(yourOptions[2]).toHaveTextContent("Wellfleet Harbor");
    expect(yourOptions[2]).toHaveTextContent("Admin");

    expect(screen.queryByRole("group", { name: "Active on PierKeeper" })).not.toBeInTheDocument();

    fireEvent.click(yourOptions[2]);
    expect(onSelectTown).toHaveBeenCalledWith({
      type: "Feature",
      id: "wellfleet",
      geometry: null,
      properties: {
        name: "Wellfleet Harbor",
        municipality: "Wellfleet Harbor",
        slug: "wellfleet",
      },
    });
  });

  it("shows empty notice when no towns qualify or run on PierKeeper", () => {
    render(
      <ChartSearch
        towns={{
          type: "FeatureCollection",
          features: [TOWNS.features[1]],
        }}
        memberships={[]}
        onSelectTown={vi.fn()}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.focus(input);
    expect(screen.getByText("No active harbors yet.")).toBeInTheDocument();
  });

  it("switches between default sections and typed search and supports keyboard navigation across sections", () => {
    const onSelectTown = vi.fn();
    render(
      <div>
        <ChartSearch
          towns={TOWNS}
          memberships={[
            { slug: "provincetown", name: "Provincetown Harbor", role: "admin", hasActivity: false },
          ]}
          onSelectTown={onSelectTown}
        />
        <button type="button">Outside</button>
      </div>,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.focus(input);
    expect(screen.getByRole("group", { name: "Your towns" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Active on PierKeeper" })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Truro" } });
    expect(screen.queryByRole("group", { name: "Your towns" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Truro/i })).toHaveTextContent("Listed harbor");

    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByRole("group", { name: "Your towns" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Active on PierKeeper" })).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveTextContent("Camden");

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectTown).toHaveBeenCalledWith(TOWNS.features[2]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "ArrowUp" });
    const reopenedOptions = screen.getAllByRole("option");
    expect(reopenedOptions[1]).toHaveAttribute("aria-selected", "true");

    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("searches harbors and moorings across authorities and supports click and keyboard pick", async () => {
    const onSelectTown = vi.fn();
    const onSelectHarbor = vi.fn();
    const onSelectMooring = vi.fn();
    server.use(
      http.get("*/api/v1/chart/search", ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        if (q === "town") {
          return HttpResponse.json({
            harbors: [
              {
                id: "h-1",
                name: "Provincetown Town Basin",
                tenantSlug: "provincetown",
                tenantName: "Provincetown Harbor",
                state: "MA",
                lng: -70.18,
                lat: 42.05,
              },
            ],
            moorings: [
              {
                id: "m-1",
                label: "TOWN-101",
                status: "available",
                tenantSlug: "provincetown",
                tenantName: "Provincetown Harbor",
                state: "MA",
                lng: -70.181,
                lat: 42.049,
              },
              {
                id: "m-2",
                label: "TOWN-102",
                status: null,
                tenantSlug: "gloucester",
                tenantName: "Gloucester Harbor",
                state: null,
                lng: -70.66,
                lat: 42.61,
              },
            ],
          });
        }
        return HttpResponse.json({ harbors: [], moorings: [] });
      }),
    );

    render(
      <ChartSearch
        towns={TOWNS}
        onSelectTown={onSelectTown}
        onSelectHarbor={onSelectHarbor}
        onSelectMooring={onSelectMooring}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.change(input, { target: { value: "town" } });

    const harborsGroup = await screen.findByRole("group", { name: "Harbors" });
    const harborOption = within(harborsGroup).getByRole("option", { name: /Provincetown Town Basin/i });
    expect(harborOption).toHaveTextContent("Provincetown Harbor, MA");
    expect(harborOption).toHaveTextContent("Harbor");

    const mooringsGroup = screen.getByRole("group", { name: "Moorings" });
    const mooringOptions = within(mooringsGroup).getAllByRole("option");
    expect(mooringOptions[0]).toHaveTextContent("TOWN-101");
    expect(mooringOptions[0]).toHaveTextContent("Available");
    expect(mooringOptions[1]).toHaveTextContent("TOWN-102");
    expect(mooringOptions[1]).toHaveTextContent("Gloucester Harbor");
    expect(mooringOptions[1]).toHaveTextContent("Mooring");

    // ArrowDown crosses from Towns -> Harbors -> Moorings; Enter selects the highlighted harbor.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Provincetown");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(harborOption).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(mooringOptions[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(harborOption).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSelectHarbor).toHaveBeenCalledWith(
      expect.objectContaining({ id: "h-1", tenantSlug: "provincetown", name: "Provincetown Town Basin" }),
    );
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "town" } });
    const mooringRow = await screen.findByRole("option", { name: /TOWN-101/i });
    fireEvent.click(mooringRow);
    expect(onSelectMooring).toHaveBeenCalledWith(
      expect.objectContaining({ id: "m-1", tenantSlug: "provincetown", label: "TOWN-101" }),
    );
    expect(onSelectTown).not.toHaveBeenCalled();
  });

  it("shows an error message when remote search fails, both alone and below matching towns", async () => {
    server.use(http.get("*/api/v1/chart/search", () => new HttpResponse(null, { status: 500 })));

    render(<ChartSearch towns={TOWNS} onSelectTown={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });

    fireEvent.change(input, { target: { value: "Atlantis" } });
    await waitFor(() =>
      expect(screen.getByText("Could not search harbors and moorings.")).toBeInTheDocument(),
    );

    fireEvent.change(input, { target: { value: "Camden" } });
    expect(screen.getByRole("option", { name: /Camden/i })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText("Could not search harbors and moorings.")).toBeInTheDocument(),
    );
  });

  it("renders the listbox on an opaque Tideline paper surface without nested glass blur", () => {
    render(
      <ChartSearch
        towns={TOWNS}
        memberships={[
          { slug: "provincetown", name: "Provincetown Harbor", role: "admin", hasActivity: false },
        ]}
        onSelectTown={vi.fn()}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" });
    fireEvent.focus(input);

    const emptyListbox = screen.getByRole("listbox", { name: "Your towns and active harbors" });
    expect(emptyListbox).toHaveClass("bg-tideline-paper", "border-tideline-line");
    expect(emptyListbox).not.toHaveClass("tideline-glass-place");

    fireEvent.change(input, { target: { value: "Truro" } });
    const filteredListbox = screen.getByRole("listbox", { name: "Matching towns, harbors, and moorings" });
    expect(filteredListbox).toHaveClass("bg-tideline-paper", "border-tideline-line");
    expect(filteredListbox).not.toHaveClass("tideline-glass-place");
  });

  it("deduplicates repeated state abbreviations in sublabels while keeping distinct harbor names", () => {
    const towns: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "1",
          geometry: { type: "Point", coordinates: [-70.18, 42.05] },
          properties: { geoid: "1", name: "Provincetown", municipality: "Provincetown, MA", state: "MA", slug: "provincetown-ma" },
        },
        {
          type: "Feature",
          id: "2",
          geometry: { type: "Point", coordinates: [-69.97, 41.83] },
          properties: { geoid: "2", name: "Eastham", municipality: "Eastham MA", state: "MA", slug: "eastham-ma" },
        },
        {
          type: "Feature",
          id: "3",
          geometry: { type: "Point", coordinates: [-70.66, 42.61] },
          properties: { geoid: "3", name: "Gloucester", municipality: "Gloucester Harbor", state: "MA", slug: "gloucester-ma" },
        },
        {
          type: "Feature",
          id: "4",
          geometry: { type: "Point", coordinates: [-70.05, 41.99] },
          properties: { geoid: "4", name: "Truro", municipality: "", state: "MA", slug: "truro-ma" },
        },
        {
          type: "Feature",
          id: "5",
          geometry: { type: "Point", coordinates: [-70.03, 41.93] },
          properties: { geoid: "5", name: "Wellfleet", municipality: "Wellfleet Harbor", state: "", slug: "wellfleet-ma" },
        },
        {
          type: "Feature",
          id: "6",
          geometry: { type: "Point", coordinates: [-71.05, 42.36] },
          properties: { geoid: "6", name: "Boston", municipality: "Boston", state: "MA", slug: "boston-ma" },
        },
      ],
    };

    render(<ChartSearch towns={towns} onSelectTown={vi.fn()} />);
    fireEvent.focus(screen.getByRole("combobox", { name: "Search harbors, towns, or moorings" }));

    const provincetown = screen.getByRole("option", { name: /Provincetown/i });
    expect(within(provincetown).getByText("Provincetown, MA")).toBeInTheDocument();
    expect(within(provincetown).queryByText("Provincetown, MA, MA")).not.toBeInTheDocument();

    const eastham = screen.getByRole("option", { name: /Eastham/i });
    expect(within(eastham).getByText("Eastham MA")).toBeInTheDocument();
    expect(within(eastham).queryByText("Eastham MA, MA")).not.toBeInTheDocument();

    const gloucester = screen.getByRole("option", { name: /Gloucester/i });
    expect(within(gloucester).getByText("Gloucester Harbor, MA")).toBeInTheDocument();

    const wellfleet = screen.getByRole("option", { name: /Wellfleet/i });
    expect(within(wellfleet).getByText("Wellfleet Harbor")).toBeInTheDocument();

    const truro = screen.getByRole("option", { name: /Truro/i });
    expect(within(truro).getByText("MA")).toBeInTheDocument();

    const boston = screen.getByRole("option", { name: /Boston/i });
    expect(within(boston).getByText("MA")).toBeInTheDocument();
  });
});
