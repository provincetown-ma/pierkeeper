import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { apiPath } from "../lib/appBase";
import {
  FieldsBox,
  isFieldValueEmpty,
  type FieldsBoxField,
} from "./FieldsBox";

const SAMPLE_FIELDS: FieldsBoxField[] = [
  { key: "hull_id", label: "Hull ID", type: "text", mono: true },
  { key: "draft_ft", label: "Draft", type: "number", unit: "ft" },
  { key: "commercial", label: "Commercial", type: "boolean" },
  { key: "inspection_date", label: "Inspection date", type: "date" },
  {
    key: "preferred_contact",
    label: "Preferred contact",
    type: "select",
    options: ["Email", "Phone", "Text message"],
  },
  { key: "seasonal_address", label: "Seasonal address", type: "address" },
  {
    key: "insurance_cert",
    label: "Insurance certificate",
    type: "document",
    documentNames: { "doc-1": "Policy-2026.pdf" },
  },
  { key: "notes", label: "Harbor notes", type: "text" },
];

describe("FieldsBox", () => {
  it("detects empty values by type while treating false and 0 as real values", () => {
    expect(isFieldValueEmpty("boolean", false)).toBe(false);
    expect(isFieldValueEmpty("boolean", true)).toBe(false);
    expect(isFieldValueEmpty("boolean", undefined)).toBe(true);
    expect(isFieldValueEmpty("boolean", null)).toBe(true);

    expect(isFieldValueEmpty("number", 0)).toBe(false);
    expect(isFieldValueEmpty("number", "0")).toBe(false);
    expect(isFieldValueEmpty("number", "")).toBe(true);
    expect(isFieldValueEmpty("number", null)).toBe(true);
    expect(isFieldValueEmpty("number", Number.NaN)).toBe(true);

    expect(isFieldValueEmpty("text", "")).toBe(true);
    expect(isFieldValueEmpty("text", "   ")).toBe(true);
    expect(isFieldValueEmpty("text", "Wood")).toBe(false);

    expect(isFieldValueEmpty("date", "")).toBe(true);
    expect(isFieldValueEmpty("date", "2026-09-29")).toBe(false);

    expect(isFieldValueEmpty("select", "")).toBe(true);
    expect(isFieldValueEmpty("select", "Email")).toBe(false);

    expect(isFieldValueEmpty("address", {})).toBe(true);
    expect(isFieldValueEmpty("address", { street: "  " })).toBe(true);
    expect(isFieldValueEmpty("address", { street: "12 Bradford St" })).toBe(false);

    expect(isFieldValueEmpty("document", [])).toBe(true);
    expect(isFieldValueEmpty("document", "")).toBe(true);
    expect(isFieldValueEmpty("document", ["doc-1"])).toBe(false);
  });

  it("renders configured order, units, document links, Tideline typography, and Unknown · Add for missing fields", () => {
    const { container } = render(
      <FieldsBox
        title="Vessel details"
        canEdit
        fields={SAMPLE_FIELDS}
        values={{
          hull_id: "HL-2208841",
          draft_ft: 0,
          commercial: false,
          inspection_date: "2026-09-29",
          insurance_cert: "doc-1",
        }}
      />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass("tideline-surface", "tideline-type");

    const region = screen.getByRole("region", { name: "Vessel details" });
    const terms = Array.from(region.querySelectorAll("dt")).map((el) => el.textContent);
    expect(terms).toEqual([
      "Hull ID",
      "Draft",
      "Commercial",
      "Inspection date",
      "Preferred contact",
      "Seasonal address",
      "Insurance certificate",
      "Harbor notes",
    ]);

    const hullEl = within(region).getByText("HL-2208841");
    expect(hullEl).toHaveClass("tideline-mono");

    const draftEl = within(region).getByText("0 ft");
    expect(draftEl).toHaveClass("tideline-tabular");

    expect(within(region).getByText("No")).toBeInTheDocument();

    const dateEl = within(region).getByText("Sep 29, 2026");
    expect(dateEl).toHaveClass("tideline-tabular");

    const docLink = within(region).getByRole("link", { name: "Policy-2026.pdf" });
    expect(docLink).toHaveAttribute("href", apiPath("/documents/doc-1"));
    expect(docLink).toHaveAttribute("target", "_blank");
    expect(docLink).toHaveClass("min-h-11", "focus-visible:outline-tideline-magenta");

    // Missing fields (preferred_contact, seasonal_address, notes) render Unknown · Add.
    expect(within(region).getAllByText("Unknown")).toHaveLength(3);
    const addContactBtn = within(region).getByRole("button", { name: "Add Preferred contact" });
    expect(addContactBtn).toHaveClass("min-h-11", "focus-visible:outline-tideline-magenta");
    expect(within(region).getByRole("button", { name: "Add Seasonal address" })).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Add Harbor notes" })).toBeInTheDocument();
  });

  it("renders a missing boolean field as Unknown · Add while preserving numeric 0", () => {
    render(
      <FieldsBox
        title="Permit facts"
        canEdit
        fields={[
          { key: "winter_storage", label: "Winter storage", type: "boolean" },
          { key: "mooring_depth", label: "Depth", type: "number", unit: "ft" },
        ]}
        values={{ mooring_depth: 0 }}
      />,
    );

    expect(screen.getByText("0 ft")).toBeInTheDocument();
    expect(screen.getByText("Unknown")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Winter storage" })).toBeInTheDocument();
  });

  it("focuses the inline input directly when clicking Unknown · Add and autosaves via useAutosave and SaveStatus", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async (saved: Record<string, unknown>) => ({ ok: true, saved }));

    const { container } = render(
      <FieldsBox
        title="Person details"
        canEdit
        idPrefix="person"
        autosaveDelayMs={20}
        fields={[
          { key: "full_name", label: "Full name", type: "text" },
          { key: "notes", label: "Harbor notes", type: "text" },
          { key: "seasonal_address", label: "Seasonal address", type: "address" },
        ]}
        values={{ full_name: "Maria Costa" }}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add Harbor notes" }));

    const notesInput = screen.getByLabelText("Harbor notes");
    expect(notesInput).toHaveFocus();
    expect(container.querySelectorAll("form")).toHaveLength(1);
    expect(container.querySelectorAll("form form")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Save$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cancel$/i })).not.toBeInTheDocument();

    await user.type(notesInput, "Keeps skiff at slip 4");

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        full_name: "Maria Costa",
        notes: "Keeps skiff at slip 4",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved ✓");

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText("Keeps skiff at slip 4")).toBeInTheDocument();

    // Clicking Add on a missing address field focuses its street input directly.
    await user.click(screen.getByRole("button", { name: "Add Seasonal address" }));
    expect(screen.getByLabelText("Street")).toHaveFocus();
  });

  it("focuses select input on Add and saves discrete changes immediately", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => ({ ok: true }));

    render(
      <FieldsBox
        title="Contact preferences"
        canEdit
        idPrefix="prefs"
        fields={[
          {
            key: "preferred_contact",
            label: "Preferred contact",
            type: "select",
            options: ["Email", "Phone"],
          },
        ]}
        values={{}}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add Preferred contact" }));
    const select = screen.getByLabelText("Preferred contact");
    expect(select).toHaveFocus();

    await user.selectOptions(select, "Phone");
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({ preferred_contact: "Phone" });
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved ✓");
  });

  it("shows SaveStatus error with inline Retry and field-level validation errors", async () => {
    const user = userEvent.setup();
    let allowSave = false;
    const onSave = vi.fn(async () => {
      if (!allowSave) {
        return {
          ok: false,
          error: "Could not save vessel details.",
          fieldErrors: { notes: "Notes cannot contain control characters." },
        };
      }
      return { ok: true };
    });

    render(
      <FieldsBox
        title="Vessel details"
        canEdit
        autosaveDelayMs={20}
        fields={[
          { key: "hull_id", label: "Hull ID", type: "text", required: true },
          { key: "notes", label: "Notes", type: "text" },
        ]}
        values={{ hull_id: "HL-100" }}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const hullInput = screen.getByLabelText(/Hull ID/);
    await user.clear(hullInput);
    await user.tab();

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    await user.type(hullInput, "HL-200");
    await user.type(screen.getByLabelText("Notes"), "Updated note");

    const status = screen.getByRole("status");
    await waitFor(() => {
      expect(status).toHaveTextContent("Could not save vessel details.");
    });
    expect(screen.getByText("Notes cannot contain control characters.")).toBeInTheDocument();

    allowSave = true;
    const callsBeforeRetry = onSave.mock.calls.length;
    await user.click(within(status).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(onSave.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
      expect(status).toHaveTextContent("Saved ✓");
    });
  });

  it("supports custom documentHref for staff document routes", () => {
    render(
      <FieldsBox
        title="Documents"
        fields={[{ key: "doc", label: "Survey", type: "document" }]}
        values={{ doc: "doc-99" }}
        documentHref={(id) => `/provincetown/api/v1/admin/documents/${id}`}
      />,
    );

    expect(screen.getByRole("link", { name: "View document" })).toHaveAttribute(
      "href",
      "/provincetown/api/v1/admin/documents/doc-99",
    );
  });

  it("hides Edit and Add controls for read-only viewers", () => {
    render(
      <FieldsBox
        title="Vessel details"
        canEdit={false}
        readOnlyNote="Vessel details are maintained by the owner."
        fields={[
          { key: "make", label: "Make", type: "text" },
          { key: "model", label: "Model", type: "text" },
        ]}
        values={{ make: "Boston Whaler" }}
      />,
    );

    expect(screen.getByText("Vessel details are maintained by the owner.")).toBeInTheDocument();
    expect(screen.getByText("Boston Whaler")).toBeInTheDocument();
    expect(screen.getByText("Unknown")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add/i })).not.toBeInTheDocument();
  });

  it("keeps loading, empty, and error retry states separate from Unknown", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    const { rerender } = render(
      <FieldsBox
        title="Person details"
        status="loading"
        loadingMessage="Loading person details…"
        fields={SAMPLE_FIELDS}
        values={{}}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading person details…");
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();

    rerender(
      <FieldsBox
        title="Person details"
        status="error"
        errorMessage="Person details could not be loaded."
        retryLabel="Retry person details"
        onRetry={onRetry}
        fields={SAMPLE_FIELDS}
        values={{}}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Person details could not be loaded.");
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry person details" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <FieldsBox
        title="Person details"
        status="ready"
        emptyMessage="No fields configured."
        fields={[]}
        values={{}}
      />,
    );
    expect(screen.getByText("No fields configured.")).toBeInTheDocument();
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  it("uses FormShell embedded mode with zero nested <form> elements inside an outer form", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <form aria-label="Outer form">
        <FieldsBox
          title="Person details"
          canEdit
          embedded
          fields={[{ key: "hailing_port", label: "Hailing port", type: "text" }]}
          values={{}}
        />
      </form>,
    );

    await user.click(screen.getByRole("button", { name: "Add Hailing port" }));
    expect(screen.getByLabelText("Hailing port")).toHaveFocus();
    expect(container.querySelectorAll("form")).toHaveLength(1);
    expect(container.querySelectorAll("form form")).toHaveLength(0);
  });

  it("supports responsive 1440 px two-column and 390 px single-column layout grids", () => {
    const { container } = render(
      <FieldsBox
        title="Vessel details"
        canEdit
        fields={[
          { key: "make", label: "Make", type: "text" },
          { key: "model", label: "Model", type: "text" },
          { key: "seasonal_address", label: "Seasonal address", type: "address" },
        ]}
        values={{ make: "Grady-White" }}
      />,
    );

    const dl = container.querySelector("dl");
    expect(dl).toHaveClass("grid-cols-1", "sm:grid-cols-2");

    const addressRow = container.querySelector('[data-field-key="seasonal_address"]');
    expect(addressRow).toHaveClass("sm:col-span-2");
  });

  it("delegates header Edit to onEdit when supplied while keeping Unknown · Add inline", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();

    render(
      <FieldsBox
        title="Vessel details"
        canEdit
        editLabel="Edit vessel details"
        onEdit={onEdit}
        fields={[
          { key: "make", label: "Make", type: "text" },
          { key: "color", label: "Color", type: "text" },
        ]}
        values={{ make: "Grady-White" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit vessel details" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Make")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add Color" }));
    expect(screen.getByLabelText("Color")).toHaveFocus();
  });

  it("supports textarea fields and maps fieldValues. error keys onto inline inputs", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => ({
      ok: false,
      error: "Fix highlighted field.",
      fieldErrors: { "fieldValues.notes": "Keep notes under 200 characters." },
    }));

    const { container } = render(
      <FieldsBox
        title="Mooring custom fields"
        canEdit
        autosaveDelayMs={20}
        fields={[{ key: "notes", label: "Inspection notes", type: "textarea" }]}
        values={{}}
        onSave={onSave}
      />,
    );

    expect(container.querySelector('[data-field-key="notes"]')).toHaveClass("sm:col-span-2");
    await user.click(screen.getByRole("button", { name: "Add Inspection notes" }));
    const textarea = screen.getByLabelText("Inspection notes");
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea).toHaveFocus();

    await user.type(textarea, "Too long");
    await user.tab();

    const fieldWrap = textarea.closest('[data-edit-field="notes"]') as HTMLElement;
    expect(
      await within(fieldWrap).findByText("Keep notes under 200 characters."),
    ).toBeInTheDocument();
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(textarea).toHaveValue("Too long");
  });
});
