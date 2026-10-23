import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { PolicyForm } from "./PolicyForm";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

const meWithReading = http.get("*/api/v1/auth/me", () =>
  HttpResponse.json({ ...defaultMe, features: { insuranceExtraction: true } }),
);

const draft = {
  documentId: "d1",
  readable: true,
  fields: {
    insuredName: "Jane Mariner",
    provider: "Harbor Mutual Insurance Company",
    policyNumber: "POL0000001",
    effectiveDate: "2025-06-21",
    expiryDate: "2026-06-21",
    liabilityLimitCents: 50000000,
    hullId: "ABC12345D404",
    agentName: "Bay State Agency",
    agentPhone: "555-010-2883",
  },
  notes: ["The certificate lists two insured names."],
};

function mount(extra: Parameters<typeof server.use> = []) {
  server.use(...extra);
  return renderWithProviders(<PolicyForm brand="#0ea5e9" onSaved={() => {}} />, { route: "/account/insurance" });
}

describe("PolicyForm", () => {
  it("hides the certificate picker when the deployment cannot read certificates", async () => {
    mount();
    await screen.findByPlaceholderText(/jane mariner/i);
    expect(screen.queryByRole("button", { name: /fill from your insurance certificate/i })).not.toBeInTheDocument();
  });

  it("reads a certificate, fills and tags the inputs, shows the notes, and saves the draft with the document", async () => {
    let posted: Record<string, unknown> | null = null;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.json(draft)),
      http.post("*/api/v1/insurance-policies", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "p1", insuredName: "Jane Mariner", documentId: "d1" });
      }),
    ]);
    const file = new File(["%PDF-1.4"], "coi.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), file);

    expect(await screen.findByDisplayValue("POL0000001")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Jane Mariner")).toBeInTheDocument();
    expect(screen.getByDisplayValue("500000")).toBeInTheDocument(); // dollars
    expect(screen.getByDisplayValue("ABC12345D404")).toBeInTheDocument();
    expect(screen.getByText("The certificate lists two insured names.")).toBeInTheDocument();
    expect(screen.getByText("coi.pdf")).toBeInTheDocument();
    // Nine inputs were filled: name, provider, number, effective, expiry, liability, hull, agent name, agent phone.
    expect(screen.getAllByText(/from your certificate/i).length).toBe(9);

    // Editing a filled input drops its tag.
    const number = screen.getByDisplayValue("POL0000001");
    await user.clear(number);
    await user.type(number, "BUS1");
    expect(screen.getAllByText(/from your certificate/i).length).toBe(8);

    await user.click(screen.getByRole("button", { name: /save policy/i }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({
      insuredName: "Jane Mariner",
      policyNumber: "BUS1",
      liabilityLimitCents: 50000000,
      hullId: "ABC12345D404",
      documentId: "d1",
    });
  });

  it("shows the message of an unreadable certificate and keeps the file attached", async () => {
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () =>
        HttpResponse.json({ ...draft, readable: false, fields: {}, notes: ["We could not read this certificate. Type the details."] }),
      ),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "blur.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText(/we could not read this certificate/i)).toBeInTheDocument();
    expect(screen.getByText("blur.jpg")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/jane mariner/i)).toHaveValue("");
  });

  it("shows the server's refusal under the picker (a limit)", async () => {
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () =>
        HttpResponse.json({ message: "You have reached today's limit for reading certificates. Type the details, or try again tomorrow.", field: "file" }, { status: 429 }),
      ),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "c.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/today's limit/i);
  });

  it("✕ detaches the certificate and the saved body carries no documentId", async () => {
    let posted: Record<string, unknown> | null = null;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.json(draft)),
      http.post("*/api/v1/insurance-policies", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "p1", insuredName: "Jane Mariner" });
      }),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "coi.pdf", { type: "application/pdf" }));
    await screen.findByDisplayValue("POL0000001");
    await user.click(screen.getByRole("button", { name: /remove the certificate from this policy/i }));
    expect(screen.queryByText("coi.pdf")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /save policy/i }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect((posted as unknown as Record<string, unknown>).documentId).toBeNull();
  });

  it("never nests a form", async () => {
    mount([meWithReading]);
    await screen.findByPlaceholderText(/jane mariner/i);
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });
});
