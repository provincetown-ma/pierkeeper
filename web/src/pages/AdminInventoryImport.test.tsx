/// <reference types="vite/client" />
import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import placesCsv from "../inventory/__fixtures__/places.csv?raw";
import AdminInventoryImport from "./AdminInventoryImport";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

const ROOT = "00000000-0000-0000-0000-0000000000a0";

let bodies: unknown[] = [];
let answers: (() => Response)[] = [];

beforeEach(() => {
  bodies = [];
  answers = [];
  server.use(
    http.get("*/api/v1/admin/inventory", () => HttpResponse.json([])),
    http.post("*/api/v1/admin/inventory/import", async ({ request }) => {
      bodies.push(await request.json());
      const next = answers.shift();
      return next ? next() : HttpResponse.json({ rootId: ROOT, created: 10, updated: 0, groupsCreated: 3 });
    }),
  );
});

function renderWizard() {
  return renderWithProviders(<AdminInventoryImport />, {
    routes: [
      { path: "/admin/inventory/import", element: <AdminInventoryImport /> },
      { path: "/admin/inventory/:rootId", element: <p>The tree</p> },
    ],
    route: "/admin/inventory/import",
  });
}

describe("AdminInventoryImport (the import wizard)", () => {
  it("imports the kayak rows of the fixture: preview, row errors, then the result", async () => {
    answers.push(() =>
      HttpResponse.json(
        {
          message: "1 row has a problem. Nothing was imported.",
          rowErrors: [{ index: 1, code: "002", field: "code", message: "Code 002 is in another inventory." }],
        },
        { status: 400 },
      ),
    );
    const { user } = renderWizard();
    const picker = await screen.findByLabelText("CSV file");
    expect(document.title).toMatch(/^Import places/);

    const file = new File([placesCsv], "places.csv", { type: "text/csv" });
    await user.upload(picker, file);

    // Step 2: the header row is found under the title rows, and the Type column is chosen.
    const rows = await screen.findByRole("region", { name: "Rows" });
    expect(within(rows).getByLabelText("Header row")).toHaveDisplayValue(/^Line 3: Property, Harbor, Location, Type/);
    expect(within(rows).getByLabelText("Only rows where this column…")).toHaveDisplayValue("Type");
    await user.selectOptions(within(rows).getByLabelText("…has this value"), "Kayak Rack");

    // Step 3: the guesses (code column, leading code, Location groups, GPS) are already set.
    const cols = screen.getByRole("region", { name: "Columns" });
    expect(within(cols).getByLabelText("Code column")).toHaveDisplayValue("Property (col 1)");
    expect(within(cols).getByRole("checkbox")).toBeChecked();
    expect(within(cols).getByLabelText("Group")).toHaveDisplayValue("Column: Location");
    expect(within(cols).getByLabelText("GPS column")).toHaveDisplayValue("GPS");
    await user.type(within(cols).getByLabelText("Name of the new inventory"), "Kayak racks");
    await user.click(within(cols).getByRole("button", { name: "+ Add trait" }));
    await user.type(within(cols).getByLabelText("Trait name"), "Level");
    await user.type(within(cols).getByLabelText("Choices (separate them with commas)"), "Top, Middle Upper, Middle Lower, Middle, Bottom");

    // Step 4: the preview.
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByText("10 units in 3 groups.")).toBeInTheDocument();
    const groups = within(preview).getByRole("list", { name: "Groups" });
    expect(within(groups).getByText("Harbor Rd: 5 units")).toBeInTheDocument();
    expect(within(groups).getByText("Bay St.: 4 units")).toBeInTheDocument();
    expect(within(groups).getByText("Bay - St: 1 unit")).toBeInTheDocument();
    expect(within(within(preview).getByRole("list", { name: "Sample units" })).getByText("001 · Harbor Rd · Top")).toBeInTheDocument();
    expect(within(preview).getByRole("region", { name: "Possible typos" })).toHaveTextContent("Bay - St: 1 unit. Is this group name a typo?");
    const skipped = within(preview).getByRole("region", { name: "Rows left out" });
    expect(skipped).toHaveTextContent('Line 14: "Test" is a test row');
    expect(skipped).toHaveTextContent("Line 15: no code");
    expect(within(preview).getByRole("region", { name: "No trait found" })).toHaveTextContent('Line 13 (010): no Level found in "010 - Bay St. Sideways"');

    // The server refuses one row: the list names its spreadsheet line.
    await user.click(within(preview).getByRole("button", { name: "Import 10 units" }));
    const errs = await within(preview).findByRole("list", { name: "Row errors" });
    expect(errs).toHaveTextContent("Line 5 (002): Code 002 is in another inventory.");

    // The request holds only place data: no person column value.
    const body = bodies[0] as { rootName: string; traitDefs: unknown[]; units: { code: string }[] };
    expect(body.rootName).toBe("Kayak racks");
    expect(body.traitDefs).toEqual([
      { key: "level", label: "Level", fieldType: "select", options: ["Top", "Middle Upper", "Middle Lower", "Middle", "Bottom"] },
    ]);
    expect(body.units.map((u) => u.code)).toEqual(["001", "002", "003", "004", "005", "006", "007", "008", "009", "010"]);
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/example\.invalid|Fake|Phony|Sample, Someone|Nowhere|555-|\$25/);
    for (const u of body.units) expect(Object.keys(u).every((k) => ["code", "group", "traits", "point"].includes(k))).toBe(true);

    // A second try succeeds: the counts and a link to the tree.
    await user.click(within(preview).getByRole("button", { name: "Import 10 units" }));
    const done = await screen.findByRole("status", { name: "Import result" });
    expect(done).toHaveTextContent("10 new units");
    expect(done).toHaveTextContent("3 new groups");
    expect(within(done).getByRole("link", { name: "Open the inventory" })).toHaveAttribute("href", `/admin/inventory/${ROOT}`);
    expect(bodies).toHaveLength(2);
  });

  it("blocks the import while the file has duplicate codes", async () => {
    const { user } = renderWizard();
    const csv = "Space,Location\nA 1,North\nA 1,North\nB 2,South\n";
    await user.upload(await screen.findByLabelText("CSV file"), new File([csv], "dups.csv", { type: "text/csv" }));
    const cols = await screen.findByRole("region", { name: "Columns" });
    await user.type(within(cols).getByLabelText("Name of the new inventory"), "Dock");
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByRole("region", { name: "Duplicate codes in the file" })).toHaveTextContent("Code A 1 is on more than one row.");
    expect(within(preview).getByRole("button", { name: "Import 3 units" })).toBeDisabled();
    await waitFor(() => expect(bodies).toHaveLength(0));
  });
});
