import { afterEach, describe, it, expect, vi } from "vitest";
import { act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { PolicyForm } from "./PolicyForm";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

afterEach(() => {
  vi.useRealTimers();
});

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

function mount(extra: Parameters<typeof server.use> = [], editing?: React.ComponentProps<typeof PolicyForm>["editing"]) {
  server.use(...extra);
  return renderWithProviders(<PolicyForm brand="#0ea5e9" editing={editing} onSaved={() => {}} />, { route: "/account/insurance" });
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

    await user.click(screen.getByRole("button", { name: /add policy/i }));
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
    await user.click(screen.getByRole("button", { name: /add policy/i }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect((posted as unknown as Record<string, unknown>).documentId).toBeNull();
  });

  it("never nests a form", async () => {
    mount([meWithReading]);
    await screen.findByPlaceholderText(/jane mariner/i);
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("edit path: links the stored certificate, and extraction or detach autosaves immediately", async () => {
    const puts: Array<Record<string, unknown>> = [];
    const { user } = mount(
      [
        meWithReading,
        http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.json({ ...draft, documentId: "d10" })),
        http.put("*/api/v1/insurance-policies/p9", async ({ request }) => {
          const body = (await request.json()) as Record<string, unknown>;
          puts.push(body);
          return HttpResponse.json({ id: "p9", ...body });
        }),
      ],
      { id: "p9", insuredName: "Jane Mariner", documentId: "d9" },
    );
    expect(screen.queryByRole("button", { name: /save policy|add policy/i })).toBeNull();
    expect(await screen.findByRole("button", { name: "Replace certificate" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "View certificate" });
    expect(link).toHaveAttribute("href", "/provincetown/api/v1/documents/d9");
    expect(link).toHaveAttribute("target", "_blank");
    await user.upload(screen.getByLabelText(/choose your insurance certificate/i), new File(["x"], "new.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("new.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View certificate" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "new.pdf" })).not.toBeInTheDocument();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ documentId: "d10", policyNumber: "POL0000001" });
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();

    // Detaching also autosaves immediately with documentId: null.
    await user.click(screen.getByRole("button", { name: /remove the certificate from this policy/i }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1].documentId).toBeNull();
  });

  it("edit path: debounces typing, validates dates inline, and recovers from errors with Retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let failNext = true;
    const puts: Array<Record<string, unknown>> = [];
    let closed = 0;
    server.use(
      http.put("*/api/v1/insurance-policies/p9", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        puts.push(body);
        if (failNext) return HttpResponse.json({ message: "Policy save failed." }, { status: 500 });
        return HttpResponse.json({ id: "p9", ...body });
      }),
    );
    const { user } = renderWithProviders(
      <PolicyForm
        brand="#0ea5e9"
        editing={{ id: "p9", insuredName: "Jane Mariner", effectiveDate: "2026-01-01", expiryDate: "2027-01-01" }}
        onSaved={() => {}}
        onDone={() => { closed++; }}
      />,
      { route: "/account/insurance" },
    );

    const provider = await screen.findByPlaceholderText("Provider");
    await user.type(provider, "Harbor Mutual");
    expect(screen.getByText("Changes waiting to be saved")).toBeInTheDocument();
    expect(puts).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(850);
    });
    expect(await screen.findByText("Policy save failed.")).toBeInTheDocument();
    expect(puts).toHaveLength(1);

    // Clicking Done while failed keeps the form open.
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(closed).toBe(0);

    failNext = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(closed).toBe(1);
  });

  it("an unreadable certificate keeps the values the person typed", async () => {
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () =>
        HttpResponse.json({ ...draft, readable: false, fields: {}, notes: ["We could not read this certificate. Type the details."] }),
      ),
    ]);
    await user.type(await screen.findByPlaceholderText("Provider"), "Acme");
    await user.upload(screen.getByLabelText(/choose your insurance certificate/i), new File(["x"], "blur.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText(/we could not read this certificate/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Provider")).toHaveValue("Acme");
    expect(screen.getByText("blur.jpg")).toBeInTheDocument();
  });

  it("✕ clears the tags and the notes and never deletes the upload", async () => {
    let deleted = false;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.json(draft)),
      http.delete("*/api/v1/documents/:id", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "coi.pdf", { type: "application/pdf" }));
    await screen.findByDisplayValue("POL0000001");
    await user.click(screen.getByRole("button", { name: /remove the certificate from this policy/i }));
    expect(screen.queryAllByText(/from your certificate/i)).toHaveLength(0);
    expect(screen.queryByLabelText("Notes from your certificate")).not.toBeInTheDocument();
    expect(deleted).toBe(false);
  });

  it("shows a connection message after a network failure and enables the button again", async () => {
    const { user } = mount([meWithReading, http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.error())]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "c.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/check your connection/i);
    expect(screen.getByRole("button", { name: "Fill from your insurance certificate" })).toBeEnabled();
  });

  it("refuses a bad liability limit and sends nothing", async () => {
    let posted = false;
    const { user } = mount([
      http.post("*/api/v1/insurance-policies", () => {
        posted = true;
        return HttpResponse.json({ id: "p1", insuredName: "A" });
      }),
    ]);
    await user.type(await screen.findByPlaceholderText(/jane mariner/i), "Jane");
    await user.type(screen.getByPlaceholderText("e.g. 500000"), "-5");
    await user.click(screen.getByRole("button", { name: /add policy/i }));
    expect(await screen.findByText("Enter the liability limit in dollars.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("shows a server refusal of the certificate under the picker", async () => {
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () => HttpResponse.json(draft)),
      http.post("*/api/v1/insurance-policies", () =>
        HttpResponse.json({ message: "That certificate is not one of your documents.", field: "documentId" }, { status: 400 }),
      ),
    ]);
    await user.upload(await screen.findByLabelText(/choose your insurance certificate/i), new File(["x"], "coi.pdf", { type: "application/pdf" }));
    await screen.findByDisplayValue("POL0000001");
    await user.click(screen.getByRole("button", { name: /add policy/i }));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((a) => a.textContent === "That certificate is not one of your documents.")).toBe(true);
    expect(screen.queryByText("Policy added.")).not.toBeInTheDocument();
  });

  it("shows a liability limit refusal under the liability input", async () => {
    const { user } = mount([
      http.post("*/api/v1/insurance-policies", () =>
        HttpResponse.json({ message: "The liability limit cannot be negative.", field: "liabilityLimitCents" }, { status: 400 }),
      ),
    ]);
    await user.type(await screen.findByPlaceholderText(/jane mariner/i), "Jane");
    await user.click(screen.getByRole("button", { name: /add policy/i }));
    const msg = await screen.findByText("The liability limit cannot be negative.");
    expect(msg.closest("label")).toContainElement(screen.getByPlaceholderText("e.g. 500000"));
    expect(screen.getByPlaceholderText("e.g. 500000")).toHaveClass("border-red-400");
  });

  it("shows a hull id refusal under the hull id input", async () => {
    const { user } = mount([
      http.post("*/api/v1/insurance-policies", () =>
        HttpResponse.json({ message: "This value is too long (200 characters at most).", field: "hullId" }, { status: 400 }),
      ),
    ]);
    await user.type(await screen.findByPlaceholderText(/jane mariner/i), "Jane");
    await user.click(screen.getByRole("button", { name: /add policy/i }));
    const msg = await screen.findByText("This value is too long (200 characters at most).");
    const hull = document.getElementById("policy-hullId")!;
    expect(msg.closest("label")).toContainElement(hull);
    expect(hull).toHaveClass("border-red-400");
  });

  it("supports multi-file CertificatePicker uploads, merges extracted fields, manages multiple files, and handles partial failures", async () => {
    let posted: Record<string, unknown> | null = null;
    let extractCall = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          extractCall += 1;
          if (extractCall === 1) {
            return HttpResponse.json({
              documentId: "doc-1",
              readable: true,
              fields: {
                insuredName: "Jane Mariner",
                provider: "Harbor Mutual",
                policyNumber: "POL-MULTI-1",
              },
              notes: ["Page 1 read."],
            });
          }
          if (extractCall === 2) {
            return HttpResponse.json({
              documentId: "doc-2",
              readable: true,
              fields: {
                hullId: "HIN-MULTI-2",
                agentName: "Coastal Agency",
              },
              notes: ["Page 2 read."],
            });
          }
          return HttpResponse.json({ message: "Use a PDF, JPEG or PNG.", field: "file" }, { status: 415 });
        } finally {
          inFlight -= 1;
        }
      }),
      http.post("*/api/v1/insurance-policies", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "p-multi", insuredName: "Jane Mariner", documentId: posted.documentId });
      }),
    ]);

    const input = (await screen.findByLabelText(/choose your insurance certificate/i)) as HTMLInputElement;
    expect(input.multiple).toBe(true);

    const f1 = new File(["front-part"], "front.jpg", { type: "image/jpeg" });
    const f2 = new File(["back-part"], "back.jpg", { type: "image/jpeg" });
    const fBad = new File(["bad-part"], "bad.heic", { type: "image/jpeg" });
    await user.upload(input, [f1, f2]);

    expect(await screen.findByDisplayValue("POL-MULTI-1")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("HIN-MULTI-2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Coastal Agency")).toBeInTheDocument();
    expect(screen.getByText("front.jpg")).toBeInTheDocument();
    expect(screen.getByText("back.jpg")).toBeInTheDocument();
    expect(screen.getByText("Page 1 read.")).toBeInTheDocument();
    expect(screen.getByText("Page 2 read.")).toBeInTheDocument();
    expect(maxInFlight).toBeLessThanOrEqual(2);

    // Adding a bad file preserves existing ready files and surfaces the partial failure inline.
    await user.upload(input, fBad);
    expect(await screen.findByRole("alert")).toHaveTextContent(/use a pdf, jpeg or png/i);
    expect(screen.getByText("front.jpg")).toBeInTheDocument();
    expect(screen.getByText("back.jpg")).toBeInTheDocument();

    // Removing front.jpg keeps back.jpg attached with a valid documentId.
    await user.click(screen.getByRole("button", { name: "Remove the certificate from this policy: front.jpg" }));
    expect(screen.queryByText("front.jpg")).not.toBeInTheDocument();
    expect(screen.getByText("back.jpg")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /add policy/i }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({
      insuredName: "Jane Mariner",
      policyNumber: "POL-MULTI-1",
      hullId: "HIN-MULTI-2",
    });
    expect(["doc-1", "doc-2"]).toContain(posted!.documentId);
  });

  it("disables Add policy and Done while certificates are reading", async () => {
    let resolveExtract!: (val: unknown) => void;
    let extractPromise = new Promise((r) => {
      resolveExtract = r;
    });
    let posts = 0;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", async () => {
        const res = await extractPromise;
        return HttpResponse.json(res as Record<string, unknown>);
      }),
      http.post("*/api/v1/insurance-policies", () => {
        posts += 1;
        return HttpResponse.json({ id: "p-wait", insuredName: "Jane Mariner" });
      }),
    ]);

    const input = await screen.findByLabelText(/choose your insurance certificate/i);
    await user.upload(input, new File(["x"], "slow.pdf", { type: "application/pdf" }));

    await waitFor(() => {
      const readingButtons = screen.getAllByRole("button", { name: "Reading…" });
      expect(readingButtons.length).toBe(2);
      for (const b of readingButtons) expect(b).toBeDisabled();
    });
    expect(screen.queryByRole("button", { name: "Add policy" })).not.toBeInTheDocument();
    expect(posts).toBe(0);

    resolveExtract(draft);
    const submitBtn = await screen.findByRole("button", { name: "Add policy" });
    expect(submitBtn).toBeEnabled();

    // Edit mode: Done is also disabled while a replacement is reading.
    extractPromise = new Promise((r) => {
      resolveExtract = r;
    });
    let puts = 0;
    let doneCount = 0;
    server.use(
      http.put("*/api/v1/insurance-policies/p9", () => {
        puts += 1;
        return HttpResponse.json({ id: "p9", insuredName: "Jane Mariner" });
      }),
    );
    renderWithProviders(
      <PolicyForm
        brand="#0ea5e9"
        editing={{ id: "p9", insuredName: "Jane Mariner", documentId: "d9" }}
        onSaved={() => {}}
        onDone={() => {
          doneCount += 1;
        }}
      />,
      { route: "/account/insurance" },
    );
    const editInput = await screen.findAllByLabelText(/choose your insurance certificate/i);
    await user.upload(editInput[1], new File(["x"], "slow2.pdf", { type: "application/pdf" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
    });
    expect(doneCount).toBe(0);
    expect(puts).toBe(0);

    resolveExtract({ ...draft, documentId: "d10" });
    expect(await screen.findByRole("button", { name: "Done" })).toBeEnabled();
  });

  it("preserves all certificate tags without overwriting user-entered values when concurrent extractions finish", async () => {
    let extractCall = 0;
    const { user } = mount([
      meWithReading,
      http.post("*/api/v1/insurance-policies/extract", () => {
        extractCall += 1;
        if (extractCall === 1) {
          return HttpResponse.json({
            documentId: "doc-c1",
            readable: true,
            fields: {
              insuredName: "Extracted Overwrite",
              provider: "Harbor Mutual",
              policyNumber: "POL-CONC-1",
            },
            notes: [],
          });
        }
        return HttpResponse.json({
          documentId: "doc-c2",
          readable: true,
          fields: {
            insuredName: "Second Overwrite",
            hullId: "HIN-CONC-2",
            agentName: "Coastal Agency",
          },
          notes: [],
        });
      }),
    ]);

    await user.type(await screen.findByPlaceholderText(/jane mariner/i), "User Typed Owner");
    const input = screen.getByLabelText(/choose your insurance certificate/i);
    await user.upload(input, [
      new File(["p1"], "page1.jpg", { type: "image/jpeg" }),
      new File(["p2"], "page2.jpg", { type: "image/jpeg" }),
    ]);

    expect(await screen.findByDisplayValue("POL-CONC-1")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("HIN-CONC-2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Harbor Mutual")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Coastal Agency")).toBeInTheDocument();
    expect(screen.getByDisplayValue("User Typed Owner")).toBeInTheDocument();
    // 2 fields from page 1 + 2 fields from page 2 = 4 tags preserved concurrently; user field stays untagged.
    expect(screen.getAllByText(/from your certificate/i)).toHaveLength(4);
  });

  it("edit path: preserves the stored certificate when a replacement upload fails", async () => {
    const puts: Array<Record<string, unknown>> = [];
    const { user } = mount(
      [
        meWithReading,
        http.post("*/api/v1/insurance-policies/extract", () =>
          HttpResponse.json({ message: "Use a PDF, JPEG or PNG.", field: "file" }, { status: 415 }),
        ),
        http.put("*/api/v1/insurance-policies/p9", async ({ request }) => {
          const body = (await request.json()) as Record<string, unknown>;
          puts.push(body);
          return HttpResponse.json({ id: "p9", ...body });
        }),
      ],
      { id: "p9", insuredName: "Jane Mariner", documentId: "d9" },
    );

    const link = await screen.findByRole("link", { name: "View certificate" });
    expect(link).toHaveAttribute("href", "/provincetown/api/v1/documents/d9");

    await user.upload(
      screen.getByLabelText(/choose your insurance certificate/i),
      new File(["bad"], "bad.heic", { type: "image/jpeg" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/use a pdf, jpeg or png/i);
    expect(screen.getByRole("link", { name: "View certificate" })).toHaveAttribute(
      "href",
      "/provincetown/api/v1/documents/d9",
    );
    expect(puts).toHaveLength(0);

    // Subsequent edit autosave still carries documentId: "d9".
    const provider = screen.getByPlaceholderText("Provider");
    await user.type(provider, "Harbor Mutual");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ provider: "Harbor Mutual", documentId: "d9" });
  });
});
