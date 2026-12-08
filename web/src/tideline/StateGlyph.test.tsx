import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  StateGlyph,
  TIDELINE_STATES,
  stateForDomainStatus,
  type TidelineState,
} from "./StateGlyph";
import { TIDELINE_COLORS } from "./tokens";

const ALL_STATES = Object.keys(TIDELINE_STATES) as TidelineState[];

describe("StateGlyph", () => {
  it("renders all six states with visible state words and distinct SVG shapes", () => {
    const shapes = new Set<string>();
    const markups = new Set<string>();

    for (const state of ALL_STATES) {
      const spec = TIDELINE_STATES[state];
      const { container, unmount } = render(<StateGlyph state={state} />);

      expect(screen.getByText(spec.label)).toBeVisible();

      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("data-state", state);
      expect(svg).toHaveAttribute("data-shape", spec.shape);

      shapes.add(spec.shape);
      markups.add(svg!.innerHTML);
      unmount();
    }

    expect(shapes.size).toBe(6);
    expect(markups.size).toBe(6);
  });

  it("renders distinct SVG primitives for each state matching Language.dc.html", () => {
    const { container: heldContainer } = render(<StateGlyph state="held" />);
    const heldCircles = heldContainer.querySelectorAll("svg circle");
    expect(heldCircles).toHaveLength(1);
    expect(heldCircles[0]).toHaveAttribute("fill", TIDELINE_COLORS.abyss);

    const { container: openContainer } = render(<StateGlyph state="open" />);
    const openCircles = openContainer.querySelectorAll("svg circle");
    expect(openCircles).toHaveLength(1);
    expect(openCircles[0]).toHaveAttribute("fill", TIDELINE_COLORS.paper);
    expect(openCircles[0]).toHaveAttribute("stroke", TIDELINE_COLORS.abyss);

    const { container: askedContainer } = render(<StateGlyph state="asked_for" />);
    const askedCircles = askedContainer.querySelectorAll("svg circle");
    expect(askedCircles).toHaveLength(2);
    expect(askedCircles[0]).toHaveAttribute("fill-opacity", "0.18");
    expect(askedCircles[1]).toHaveAttribute("fill", TIDELINE_COLORS.magenta);

    const { container: offeredContainer } = render(<StateGlyph state="offered" />);
    const offeredCircles = offeredContainer.querySelectorAll("svg circle");
    expect(offeredCircles).toHaveLength(1);
    expect(offeredCircles[0]).toHaveAttribute("stroke", TIDELINE_COLORS.magenta);
    expect(offeredCircles[0]).toHaveAttribute("stroke-width", "2.4");

    const { container: graceContainer } = render(<StateGlyph state="in_grace" />);
    expect(graceContainer.querySelectorAll("svg path")).toHaveLength(1);
    expect(graceContainer.querySelector("svg path")).toHaveAttribute(
      "fill",
      TIDELINE_COLORS.abyss,
    );

    const { container: lapsesContainer } = render(<StateGlyph state="lapses_soon" />);
    const lapsesCircles = lapsesContainer.querySelectorAll("svg circle");
    expect(lapsesCircles).toHaveLength(2);
    expect(lapsesCircles[0]).toHaveAttribute("stroke", TIDELINE_COLORS.magenta);
    expect(lapsesCircles[1]).toHaveAttribute("fill", TIDELINE_COLORS.abyss);
  });

  it("applies Chart magenta only to states that need a person to act", () => {
    const actionStates: TidelineState[] = ["asked_for", "offered", "lapses_soon"];
    const calmStates: TidelineState[] = ["held", "open", "in_grace"];

    for (const state of actionStates) {
      const { container, unmount } = render(<StateGlyph state={state} />);
      const root = container.firstElementChild as HTMLElement;
      expect(root.className).toContain("text-tideline-magenta");
      expect(container.querySelector("svg")!.innerHTML).toContain(
        TIDELINE_COLORS.magenta,
      );
      unmount();
    }

    for (const state of calmStates) {
      const { container, unmount } = render(<StateGlyph state={state} />);
      const root = container.firstElementChild as HTMLElement;
      expect(root.className).not.toContain("text-tideline-magenta");
      expect(root.className).toContain("text-tideline-slate");
      expect(container.querySelector("svg")!.innerHTML).not.toContain(
        TIDELINE_COLORS.magenta,
      );
      unmount();
    }
  });

  it("supports custom label, size variants, and className while keeping a visible word", () => {
    const { container, rerender } = render(
      <StateGlyph state="offered" label="Offered SH-680" size="sm" className="custom-cls" />,
    );

    expect(screen.getByText("Offered SH-680")).toBeVisible();
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("custom-cls");
    const svgSm = container.querySelector("svg");
    expect(svgSm).toHaveAttribute("width", "14");
    expect(svgSm).toHaveAttribute("height", "14");

    rerender(<StateGlyph state="held" label="   " />);
    expect(screen.getByText("Held")).toBeVisible();
    const svgMd = container.querySelector("svg");
    expect(svgMd).toHaveAttribute("width", "20");
    expect(svgMd).toHaveAttribute("height", "20");
  });
});

describe("stateForDomainStatus", () => {
  it("maps known domain statuses to the six Tideline states", () => {
    const cases: ReadonlyArray<readonly [string, TidelineState]> = [
      ["held", "held"],
      ["assigned", "held"],
      ["granted", "held"],
      ["active", "held"],
      ["placed", "held"],
      ["accepted", "held"],
      ["open", "open"],
      ["available", "open"],
      ["waitlisted", "open"],
      ["asked_for", "asked_for"],
      ["submitted", "asked_for"],
      ["pending", "asked_for"],
      ["under_review", "asked_for"],
      ["requested", "asked_for"],
      ["awaiting_applicant", "asked_for"],
      ["offered", "offered"],
      ["proposed", "offered"],
      ["in_grace", "in_grace"],
      ["grace", "in_grace"],
      ["lapsing", "in_grace"],
      ["lapses_soon", "lapses_soon"],
      ["expiring", "lapses_soon"],
      ["due", "lapses_soon"],
      ["  Under Review ", "asked_for"],
      ["in-grace", "in_grace"],
      ["LAPSES_SOON", "lapses_soon"],
    ];

    for (const [domainStatus, expected] of cases) {
      expect(stateForDomainStatus(domainStatus)).toBe(expected);
    }
  });

  it("returns null for unknown or empty statuses", () => {
    expect(stateForDomainStatus("")).toBeNull();
    expect(stateForDomainStatus("   ")).toBeNull();
    expect(stateForDomainStatus("unknown")).toBeNull();
    expect(stateForDomainStatus("revoked")).toBeNull();
    expect(stateForDomainStatus("toString")).toBeNull();
    expect(stateForDomainStatus("constructor")).toBeNull();
  });
});
