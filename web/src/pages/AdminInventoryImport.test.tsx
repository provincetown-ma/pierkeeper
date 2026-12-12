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
let imported = false;

beforeEach(() => {
  bodies = [];
  answers = [];
  imported = false;
  server.use(
    // After an import, the list has the new tree (the server may have added -2 to its slug).
    http.get("*/api/v1/admin/inventory", () =>
      HttpResponse.json(imported ? [{ id: ROOT, name: "Kayak racks", slug: "kayak-racks-2", active: true, openCount: 10, totalCount: 10 }] : []),
    ),
    http.post("*/api/v1/admin/inventory/import", async ({ request }) => {
      bodies.push(await request.json());
      const next = answers.shift();
      if (next) return next();
      imported = true;
      return HttpResponse.json({ rootId: ROOT, created: 10, updated: 0, groupsCreated: 3 });
    }),
  );
});

// Typing one key at a time re-renders the whole wizard, and builds its preview again, for every
// key. These tests check the result of the typing, not the keys, so a field is filled in one
// paste event. This keeps the test fast when the machine is busy.
async function fill(user: ReturnType<typeof renderWizard>["user"], field: HTMLElement, text: string) {
  await user.click(field);
  await user.paste(text);
}

function renderWizard() {
  return renderWithProviders(<AdminInventoryImport />, {
    routes: [
      { path: "/console/inventory/import", element: <AdminInventoryImport /> },
      { path: "/console/inventory/:slug", element: <p>The tree</p> },
    ],
    route: "/console/inventory/import",
  });
}

describe("AdminInventoryImport (the import wizard)", () => {
  it("imports the kayak rows of the fixture: preview, row errors, then the result", async () => {
    answers.push(() =>
      HttpResponse.json(
        {
          message: "1 row has a problem. Nothing was imported.",
          rowErrors: [
            { index: 1, code: "002", field: "code", message: "Code 002 is in another inventory." },
            { index: 5, code: "006", field: "code", message: "Code 006 is in another inventory." },
          ],
        },
        { status: 400 },
      ),
    );
    const { user } = renderWizard();
    const picker = (await screen.findByLabelText("CSV file")) as HTMLInputElement;
    expect(picker.multiple).toBe(false);
    await waitFor(() => expect(document.title).toMatch(/^Import spots/));

    const file = new File([placesCsv], "places.csv", { type: "text/csv" });
    await user.upload(picker, file);

    // Step 2: the header row is found under the title rows, and the Type column is chosen.
    const rows = await screen.findByRole("region", { name: "Rows" });
    expect(within(rows).getByLabelText("Header row")).toHaveDisplayValue(/^Line 3: Property, Harbor, Location, Type/);
    expect(within(rows).getByLabelText("Only rows where this column…")).toHaveDisplayValue("Type");
    // Over every row, docks, the trailer lot and moorings outnumber the kayak codes, so the
    // leading-code option starts off. Filtering to the kayak rows turns it on.
    const cols = screen.getByRole("region", { name: "Columns" });
    const leading = within(cols).getByRole("checkbox");
    expect(leading).not.toBeChecked();
    await user.selectOptions(within(rows).getByLabelText("…has this value"), "Kayak Rack");
    expect(leading).toBeChecked();

    // Step 3: the guesses (code column, Location groups, GPS) are already set.
    expect(within(cols).getByLabelText("Code column")).toHaveDisplayValue("Property (col 1)");
    expect(within(cols).getByLabelText("Group")).toHaveDisplayValue("Column: Location");
    expect(within(cols).getByLabelText("GPS column")).toHaveDisplayValue("GPS");
    await fill(user, within(cols).getByLabelText("Name of the new location"), "Kayak racks");
    await user.click(within(cols).getByRole("button", { name: "+ Add trait" }));
    await fill(user, within(cols).getByLabelText("Trait name"), "Level");
    await fill(user, within(cols).getByLabelText("Choices (separate them with commas)"), "Top, Middle Upper, Middle Lower, Middle, Bottom");

    // Step 4: the preview.
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByText("14 units in 3 groups.")).toBeInTheDocument();
    const groups = within(preview).getByRole("list", { name: "Groups" });
    expect(within(groups).getByText("Harbor Rd: 6 units")).toBeInTheDocument();
    expect(within(groups).getByText("Bay St.: 6 units")).toBeInTheDocument();
    expect(within(groups).getByText("Bay - St: 2 units")).toBeInTheDocument();
    expect(within(within(preview).getByRole("list", { name: "Sample spots" })).getByText("001 · Harbor Rd · Top")).toBeInTheDocument();
    // The values found for each trait, with counts.
    expect(within(preview).getByText("Level:").parentElement).toHaveTextContent(
      "Level: Top 3 · Middle Upper 3 · Middle Lower 2 · Middle 2 · Bottom 3",
    );
    expect(within(preview).getByRole("region", { name: "Possible typos" })).toHaveTextContent("Check the group name: Bay - St (2 spots)");
    // Line numbers are the sheet's lines; the blank ",,,," line 9 still counts.
    const skipped = within(preview).getByRole("region", { name: "Rows left out" });
    expect(skipped).toHaveTextContent('Line 19: "Test" is a test row');
    expect(skipped).toHaveTextContent("Line 20: no code");
    expect(within(preview).getByRole("region", { name: "No trait found" })).toHaveTextContent('Line 14 (010): no Level found in "010 - Bay St. Sideways"');

    // The server refuses one row: the list names its spreadsheet line.
    await user.click(within(preview).getByRole("button", { name: "Import 14 units" }));
    const errs = await within(preview).findByRole("list", { name: "Row errors" });
    expect(errs).toHaveTextContent("Line 5 (002): Code 002 is in another inventory.");
    expect(errs).toHaveTextContent("Line 10 (006): Code 006 is in another inventory.");

    // The request holds only place data: no person column value.
    const body = bodies[0] as { rootName: string; rootSlug?: string; traitDefs: unknown[]; units: { code: string }[] };
    expect(body.rootName).toBe("Kayak racks");
    // The link of the new inventory fills itself from the name.
    expect(body.rootSlug).toBe("kayak-racks");
    expect(body.traitDefs).toEqual([
      { key: "level", label: "Level", fieldType: "select", options: ["Top", "Middle Upper", "Middle Lower", "Middle", "Bottom"] },
    ]);
    expect(body.units.map((u) => u.code)).toEqual([
      "001", "002", "003", "004", "005", "006", "007", "008", "009", "010", "011", "012", "013", "014",
    ]);
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/example\.invalid|Fake|Phony|Sample, Someone|Nowhere|555-|\$25/);
    for (const u of body.units) expect(Object.keys(u).every((k) => ["code", "group", "traits", "point"].includes(k))).toBe(true);

    // A change to the mapping makes the old row errors wrong, so they go.
    await user.click(leading);
    expect(within(preview).queryByRole("list", { name: "Row errors" })).not.toBeInTheDocument();
    await user.click(leading);

    // A second try succeeds: the counts and a link to the tree.
    await user.click(within(preview).getByRole("button", { name: "Import 14 units" }));
    const done = await screen.findByRole("status", { name: "Import result" });
    expect(done).toHaveTextContent("10 new units");
    expect(done).toHaveTextContent("3 new groups");
    await waitFor(() =>
      expect(within(done).getByRole("link", { name: "Open the inventory" })).toHaveAttribute("href", "/console/inventory/kayak-racks-2"),
    );
    expect(bodies).toHaveLength(2);
  });

  it("sends an edited link and shows a taken link under its field", async () => {
    answers.push(() => HttpResponse.json({ message: "docks is already used by Docks.", field: "rootSlug", rowErrors: [] }, { status: 409 }));
    const { user } = renderWizard();
    const csv = "Space,Location\nA 1,North\nB 2,South\n";
    await user.upload(await screen.findByLabelText("CSV file"), new File([csv], "docks.csv", { type: "text/csv" }));
    const cols = await screen.findByRole("region", { name: "Columns" });
    await fill(user, within(cols).getByLabelText("Name of the new location"), "Town Docks");
    const link = within(cols).getByLabelText("Link of the new location");
    expect(link).toHaveValue("town-docks");
    await user.clear(link);
    await fill(user, link, "docks");
    await fill(user, within(cols).getByLabelText("Name of the new location"), " 2");
    expect(link).toHaveValue("docks");
    await user.click(within(screen.getByRole("region", { name: "Preview" })).getByRole("button", { name: "Import 2 units" }));
    expect(await within(cols).findByText("docks is already used by Docks.")).toBeInTheDocument();
    expect((bodies[0] as { rootName: string; rootSlug: string })).toMatchObject({ rootName: "Town Docks 2", rootSlug: "docks" });
  });

  it("blocks the import while the file has duplicate codes", async () => {
    const { user } = renderWizard();
    const csv = "Space,Location\nA 1,North\nA 1,North\nB 2,South\n";
    await user.upload(await screen.findByLabelText("CSV file"), new File([csv], "dups.csv", { type: "text/csv" }));
    const cols = await screen.findByRole("region", { name: "Columns" });
    await fill(user, within(cols).getByLabelText("Name of the new location"), "Dock");
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByRole("region", { name: "Duplicate codes in the file" })).toHaveTextContent("Code A 1 is on more than one row.");
    expect(within(preview).getByRole("button", { name: "Import 3 units" })).toBeDisabled();
    await waitFor(() => expect(bodies).toHaveLength(0));
  });

  it("warns about a personal column and refuses two traits with the same name", async () => {
    const { user } = renderWizard();
    await user.upload(await screen.findByLabelText("CSV file"), new File([placesCsv], "places.csv", { type: "text/csv" }));
    const cols = await screen.findByRole("region", { name: "Columns" });
    await fill(user, within(cols).getByLabelText("Name of the new location"), "Kayak racks");
    await user.click(within(cols).getByRole("button", { name: "+ Add trait" }));
    await user.click(within(cols).getByRole("button", { name: "+ Add trait" }));
    const items = within(within(cols).getByRole("list", { name: "Trait mapping" })).getAllByRole("listitem");
    await fill(user, within(items[0]).getByLabelText("Trait name"), "Level");
    await user.selectOptions(within(items[0]).getByLabelText("Take the value"), "column");
    await user.selectOptions(within(items[0]).getByLabelText("In column"), "Owner");
    expect(within(items[0]).getByText("This column may hold personal details. Only map spot information.")).toBeInTheDocument();
    await fill(user, within(items[1]).getByLabelText("Trait name"), "level");
    expect(within(items[1]).getByText("Another trait has the same name. Give each trait its own name.")).toBeInTheDocument();
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByRole("button", { name: /^Import/ })).toBeDisabled();
  });

  it("lists at most 50 lines of a problem, then how many more", async () => {
    const { user } = renderWizard();
    const lines = ["Space,Location", ...Array.from({ length: 60 }, (_, i) => `Test,Row ${i}`), "A 1,North"];
    await user.upload(await screen.findByLabelText("CSV file"), new File([lines.join("\n")], "many.csv", { type: "text/csv" }));
    const cols = await screen.findByRole("region", { name: "Columns" });
    await fill(user, within(cols).getByLabelText("Name of the new location"), "Dock");
    const skipped = within(screen.getByRole("region", { name: "Preview" })).getByRole("region", { name: "Rows left out" });
    expect(within(skipped).getAllByRole("listitem")).toHaveLength(51);
    expect(skipped).toHaveTextContent("and 10 more");
  });

  it("offers 'find one of these choices' only for a choice or a text trait", async () => {
    const { user } = renderWizard();
    await user.upload(await screen.findByLabelText("CSV file"), new File([placesCsv], "places.csv", { type: "text/csv" }));
    const cols = await screen.findByRole("region", { name: "Columns" });
    await user.click(within(cols).getByRole("button", { name: "+ Add trait" }));
    const source = within(cols).getByLabelText("Take the value");
    expect(source).toHaveDisplayValue("Find one of these choices in the cell");
    await user.selectOptions(within(cols).getByLabelText("Trait type"), "number");
    expect(source).toHaveDisplayValue("From the whole cell");
    expect(within(source).queryByRole("option", { name: /choices/ })).not.toBeInTheDocument();
    await user.selectOptions(within(cols).getByLabelText("Trait type"), "text");
    expect(within(source).getByRole("option", { name: /choices/ })).toBeInTheDocument();
  });
});
