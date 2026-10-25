import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw/http";
import MyApplications from "./MyApplications";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// ── Fixtures ────────────────────────────────────────────────────────────────
// A non-empty default set keeps the permits/charges sections happy; individual
// tests override /applications/mine to focus on the application thread.
const noPermits: unknown[] = [];
const noCharges = { charges: [], balanceCents: 0 };

function mountWith(opts: {
  apps: unknown[];
  messages?: Record<string, unknown[]>;
  onPost?: (id: string, body: { body: string }) => void;
}) {
  const messages = opts.messages ?? {};
  server.use(
    http.get("*/api/v1/applications/mine", () => HttpResponse.json(opts.apps)),
    http.get("*/api/v1/permits/mine", () => HttpResponse.json(noPermits)),
    http.get("*/api/v1/charges/mine", () => HttpResponse.json(noCharges)),
    http.get("*/api/v1/applications/:id/messages", ({ params }) =>
      HttpResponse.json(messages[params.id as string] ?? []),
    ),
    http.post("*/api/v1/applications/:id/messages", async ({ params, request }) => {
      const body = (await request.json()) as { body: string };
      opts.onPost?.(params.id as string, body);
      return HttpResponse.json({
        id: "m-new",
        authorRole: "applicant",
        authorName: "You",
        body: body.body,
        createdAt: "2026-06-11T00:00:00Z",
      });
    }),
  );
  return renderWithProviders(<MyApplications />, { route: "/applications" });
}

describe("MyApplications — message thread (Phase 4)", () => {
  it("highlights an awaiting_applicant application and renders the HM message thread", async () => {
    mountWith({
      apps: [
        {
          id: "a1",
          kind: "point",
          status: "awaiting_applicant",
          reference: "2026-0001",
          permitTypeName: "Mooring permit",
        },
      ],
      messages: {
        a1: [
          {
            id: "m1",
            authorRole: "hm",
            authorName: "Harbor Master",
            body: "Please send your registration number.",
            createdAt: "2026-06-01T10:00:00Z",
          },
        ],
      },
    });

    // The amber "requested more information" highlight.
    expect(
      await screen.findByText(/asked for more information/i),
    ).toBeInTheDocument();

    // The HM's message renders (role label + author + body) — loaded via a
    // separate per-application /messages fetch, so await it.
    expect(
      await screen.findByText("Please send your registration number."),
    ).toBeInTheDocument();
    expect(screen.getByText("Harbor Master")).toBeInTheDocument();
    expect(screen.getByText("Harbormaster")).toBeInTheDocument(); // role badge
    // the human-readable reference renders alongside the kind label.
    expect(screen.getByText(/2026-0001/)).toBeInTheDocument();
  });

  it("posts a reply and refetches the thread + applications", async () => {
    let posted: { id: string; body: { body: string } } | null = null;
    let appsCalls = 0;
    let threadCalls = 0;

    server.use(
      http.get("*/api/v1/applications/mine", () => {
        appsCalls += 1;
        // First load: awaiting_applicant. After the reply-driven refetch the
        // backend has bounced it to under_review.
        const status = appsCalls === 1 ? "awaiting_applicant" : "under_review";
        return HttpResponse.json([
          { id: "a1", kind: "point", status, permitTypeName: "Mooring permit" },
        ]);
      }),
      http.get("*/api/v1/permits/mine", () => HttpResponse.json(noPermits)),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json(noCharges)),
      http.get("*/api/v1/applications/:id/messages", () => {
        threadCalls += 1;
        return HttpResponse.json([
          {
            id: "m1",
            authorRole: "hm",
            authorName: "Harbor Master",
            body: "Please send your registration number.",
            createdAt: "2026-06-01T10:00:00Z",
          },
        ]);
      }),
      http.post("*/api/v1/applications/:id/messages", async ({ params, request }) => {
        posted = { id: params.id as string, body: (await request.json()) as { body: string } };
        return HttpResponse.json({
          id: "m-new",
          authorRole: "applicant",
          authorName: "You",
          body: posted.body.body,
          createdAt: "2026-06-11T00:00:00Z",
        });
      }),
    );

    const { user } = renderWithProviders(<MyApplications />, { route: "/applications" });

    await screen.findByText(/asked for more information/i);
    const threadAfterLoad = threadCalls;

    await user.type(
      screen.getByPlaceholderText(/reply|message/i),
      "Registration is MA-1234.",
    );
    await user.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.id).toBe("a1");
    expect(posted!.body.body).toBe("Registration is MA-1234.");

    // The thread is refetched and the applications are reloaded (status flips).
    await waitFor(() => expect(threadCalls).toBeGreaterThan(threadAfterLoad));
    await waitFor(() => expect(appsCalls).toBeGreaterThan(1));
  });

  it("does not show the requested-more-info highlight for an ordinary application", async () => {
    mountWith({
      apps: [
        {
          id: "a2",
          kind: "point",
          status: "under_review",
          permitTypeName: "Mooring permit",
        },
      ],
      messages: { a2: [] },
    });

    await screen.findByText("Mooring permit");
    expect(screen.queryByText(/asked for more information/i)).not.toBeInTheDocument();
  });

  it("shows the complete-your-profile prompt + a Conditional badge for a conditional permit", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([
          {
            id: "p1",
            permitTypeId: "t1",
            permitTypeName: "Mooring permit",
            permitNumber: "M-1",
            status: "active",
            conditional: true,
          },
        ]),
      ),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json(noCharges)),
    );

    renderWithProviders(<MyApplications />, { route: "/applications" });

    // The prominent prompt links to the profile page.
    const prompt = await screen.findByText(/complete your profile to finalize your permit/i);
    expect(prompt).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /profile/i });
    expect(link).toHaveAttribute("href", "/account/profile");
    // The permit carries a "Conditional" badge.
    expect(screen.getByText(/^conditional$/i)).toBeInTheDocument();
  });

  it("does not show the profile prompt for a non-conditional permit", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([
          { id: "p2", permitTypeId: "t1", permitTypeName: "Mooring permit", status: "active", conditional: false },
        ]),
      ),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json(noCharges)),
    );

    renderWithProviders(<MyApplications />, { route: "/applications" });
    await screen.findByText("Mooring permit");
    expect(screen.queryByText(/complete your profile to finalize/i)).not.toBeInTheDocument();
  });

  it("shows 'Permit # pending' for a granted permit with no number yet", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([
          { id: "p3", permitTypeId: "t2", permitTypeName: "Kayak rack", permitNumber: "", status: "active", conditional: false },
        ]),
      ),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json(noCharges)),
    );

    renderWithProviders(<MyApplications />, { route: "/applications" });
    await screen.findByText("Kayak rack");
    expect(screen.getByText(/Permit # pending/i)).toBeInTheDocument();
  });

  it("keeps the proposal accept/decline UI working", async () => {
    let accepted = false;
    server.use(
      http.post("*/api/v1/applications/:id/accept", () => {
        accepted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    mountWith({
      apps: [
        {
          id: "a3",
          kind: "point",
          status: "proposed",
          permitTypeName: "Mooring permit",
          proposedPoint: JSON.stringify({ type: "Point", coordinates: [-70.5, 42.3] }),
        },
      ],
    });

    const accept = await screen.findByRole("button", { name: /^accept$/i });
    const card = accept.closest("li") ?? document.body;
    await within(card as HTMLElement).getByRole("button", { name: /^accept$/i }).click();
    await waitFor(() => expect(accepted).toBe(true));
  });
});

describe("MyApplications — clickable records (follow-up)", () => {
  it("excludes granted/terminal applications from 'Pending applications'", async () => {
    mountWith({
      apps: [
        { id: "a-granted", kind: "point", status: "granted", reference: "2026-0009", permitTypeName: "Dock slip" },
        { id: "a-sub", kind: "point", status: "submitted", reference: "2026-0010", permitTypeName: "Mooring permit" },
      ],
      messages: { "a-sub": [] },
    });
    // The in-flight application shows; the granted one does not appear under pending.
    expect(await screen.findByText(/2026-0010/)).toBeInTheDocument();
    expect(screen.queryByText(/2026-0009/)).not.toBeInTheDocument();
  });

  it("shows the unified empty state when there are no permits and no in-flight applications", async () => {
    mountWith({
      apps: [{ id: "a-granted", kind: "point", status: "granted", permitTypeName: "Dock slip" }],
    });
    // The granted app became a permit (not shown via /permits/mine here), and there's nothing
    // in flight → the single empty state, not an "In progress" section.
    expect(await screen.findByText(/don't have any permits or applications yet/i)).toBeInTheDocument();
    expect(screen.queryByText("In progress")).not.toBeInTheDocument();
  });

  it("links a pending application to its detail page", async () => {
    mountWith({
      apps: [{ id: "a-sub", kind: "point", status: "submitted", reference: "2026-0010", permitTypeName: "Mooring permit" }],
      messages: { "a-sub": [] },
    });
    // The whole card is the link to the record's own (personal) page.
    const view = await screen.findByRole("link", { name: "Open Mooring permit 2026-0010" });
    expect(view).toHaveAttribute("href", "/permits/a-sub");
  });

  it("groups permits by status under section headers (active/expired/revoked)", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([
          { id: "pa", permitTypeId: "t", permitTypeName: "Active Permit", permitNumber: "A-1", status: "active" },
          { id: "pe", permitTypeId: "t", permitTypeName: "Expired Permit", permitNumber: "E-1", status: "expired" },
          { id: "pr", permitTypeId: "t", permitTypeName: "Revoked Permit", permitNumber: "R-1", status: "revoked" },
        ]),
      ),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json(noCharges)),
    );
    renderWithProviders(<MyApplications />, { route: "/applications" });
    expect(await screen.findByText("Active Permit")).toBeInTheDocument();
    // a section header per state, and the revoked permit shows (under "Revoked", not "granted").
    expect(screen.getByText("Active permits")).toBeInTheDocument();
    expect(screen.getByText("Expired permits")).toBeInTheDocument();
    expect(screen.getByText("Revoked permits")).toBeInTheDocument();
    expect(screen.getByText("Revoked Permit")).toBeInTheDocument();
    expect(screen.queryByText(/My permits \(granted\)/)).not.toBeInTheDocument();
  });

  it("shows the balance-due banner and the permit's money on its own card", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () =>
        HttpResponse.json([
          { id: "p1", permitTypeId: "t", permitTypeName: "Mooring permit", permitNumber: "M-1", status: "active" },
        ]),
      ),
      http.get("*/api/v1/charges/mine", () =>
        HttpResponse.json({
          charges: [
            { id: "c1", kind: "permit_fee", description: "Mooring permit fee", amountCents: 5000, glCode: "4000-M", status: "owed", permitId: "p1", createdAt: "2026-01-01T00:00:00Z" },
          ],
          balanceCents: 5000,
        }),
      ),
    );
    renderWithProviders(<MyApplications />, { route: "/applications" });
    expect(await screen.findByText(/Balance due: \$50\.00/)).toBeInTheDocument();
    // The card states the money as one summary (not a list of lines) — no separate "Other
    // charges" group since the fee belongs to a shown permit.
    const card = screen.getByRole("link", { name: "Open Mooring permit M-1" }).closest("li") as HTMLElement;
    expect(within(card).getByText("$50.00 due")).toBeInTheDocument();
    expect(within(card).getByText("Fee $50.00")).toBeInTheDocument();
    // The Pay button carries the action; no sentence repeats it.
    expect(within(card).queryByText(/to settle this permit/)).not.toBeInTheDocument();
    expect(screen.queryByText("Mooring permit fee")).not.toBeInTheDocument();
    expect(screen.queryByText("Other charges")).not.toBeInTheDocument();
  });

  it("leaves an unbilled account purchase out of Other charges (My account lists it)", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/charges/mine", () =>
        HttpResponse.json({
          charges: [
            { id: "c1", kind: "product", description: "Ice × 2 (bag @ $5.00)", amountCents: 1000, status: "owed", onAccount: true, createdAt: "2026-10-01T00:00:00Z" },
            { id: "c2", kind: "product", description: "Bait × 1 (each @ $3.00)", amountCents: 300, status: "owed", onAccount: true, invoiceId: "inv-9", createdAt: "2026-10-01T00:00:00Z" },
          ],
          balanceCents: 300,
        }),
      ),
    );
    renderWithProviders(<MyApplications />, { route: "/applications" });
    // A billed account purchase is on an invoice, so it is due; an unbilled one is not.
    expect(await screen.findByText("Bait × 1 (each @ $3.00)")).toBeInTheDocument();
    expect(screen.queryByText("Ice × 2 (bag @ $5.00)")).not.toBeInTheDocument();
  });

  it("links the empty pending-applications state to /apply", async () => {
    mountWith({ apps: [] });
    const link = await screen.findByRole("link", { name: /Apply for a permit/i });
    expect(link).toHaveAttribute("href", "/apply");
  });

  it("links an owed charge to the permit it's for", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () => HttpResponse.json(noPermits)),
      http.get("*/api/v1/charges/mine", () =>
        HttpResponse.json({
          charges: [
            {
              id: "c1",
              kind: "permit_fee",
              description: "Dock slip permit",
              amountCents: 5000,
              glCode: "7200-SLIP",
              status: "owed",
              permitId: "p9",
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
          balanceCents: 5000,
        }),
      ),
    );
    renderWithProviders(<MyApplications />, { route: "/applications" });
    const charge = await screen.findByText("Dock slip permit");
    expect(charge.closest("a")).toHaveAttribute("href", "/permits/p9");
  });

  it("prefers the invoice link when a charge carries invoiceId", async () => {
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () => HttpResponse.json(noPermits)),
      http.get("*/api/v1/charges/mine", () =>
        HttpResponse.json({
          charges: [
            {
              id: "c2",
              kind: "manual",
              description: "Dock repair fee",
              amountCents: 4000,
              glCode: "6000-MISC",
              status: "owed",
              invoiceId: "inv-7",
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
          balanceCents: 4000,
        }),
      ),
    );
    renderWithProviders(<MyApplications />, { route: "/applications" });
    const charge = await screen.findByText("Dock repair fee");
    expect(charge.closest("a")).toHaveAttribute("href", "/invoices/inv-7");
  });

  it("gives the boater a way to pay an owed fee, not just an instruction to find the harbormaster", async () => {
    // The page showed "Balance due: $170.00 — pay your harbormaster directly" while two
    // open invoices sat one click away, unreachable.
    server.use(
      http.get("*/api/v1/applications/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/permits/mine", () => HttpResponse.json([
        { id: "p1", permitTypeName: "Dock Box", status: "active", permitNumber: "101", periodStart: "2026-09-24", periodEnd: "2027-03-24", fieldValues: {}, conditional: false },
      ])),
      http.get("*/api/v1/charges/mine", () => HttpResponse.json({
        balanceCents: 5000,
        charges: [
          { id: "c1", kind: "permit_fee", description: "Dock Box permit", amountCents: 5000, glCode: "4300-DOCK", status: "owed", createdAt: "2026-09-24T12:00:00Z", permitId: "p1", invoiceId: "inv-1" },
        ],
      })),
    );
    server.use(
      http.get("*/api/v1/invoices/inv-1", () =>
        HttpResponse.json({ id: "inv-1", reference: "2026-0001", status: "open", memo: "", issuedAt: "2026-09-24T12:00:00Z", totalCents: 5000, balanceCents: 5000, payable: true, payments: [] }),
      ),
    );
    const { user } = renderWithProviders(<MyApplications />, { route: "/applications" });

    // The permit's own card carries the Pay button; it opens the payment IN the card.
    const pay = await screen.findByRole("button", { name: "Make payment" });
    const card = pay.closest("li") as HTMLElement;
    expect(card).toHaveTextContent("Dock Box");
    await user.click(pay);
    // Whole or part, both visible, without leaving the page.
    expect(await within(card).findByRole("button", { name: "Pay $50.00 online" })).toBeInTheDocument();
    expect(within(card).getByRole("textbox", { name: "Amount to pay now" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open the full invoice" })).toHaveAttribute("href", "/invoices/inv-1");
    // The same button closes it.
    await user.click(within(card).getByRole("button", { name: "Close payment" }));
    expect(within(card).queryByRole("button", { name: "Pay $50.00 online" })).not.toBeInTheDocument();

    // The copy no longer claims cash or cheque is the only route.
    expect(screen.queryByText(/pay your harbormaster directly \(check or cash\)\. Each fee/i)).toBeNull();
  });

});
