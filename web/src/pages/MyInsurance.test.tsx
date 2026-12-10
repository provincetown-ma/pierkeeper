import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import MyInsurance from "./MyInsurance";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// One current policy + one already-expired policy (expiry in the past relative to today).
const current = {
  id: "p1",
  insuredName: "Jane Mariner",
  provider: "Acme Marine",
  policyNumber: "AM-100",
  effectiveDate: "2025-01-01",
  expiryDate: "2099-01-01",
};
const expired = {
  id: "p2",
  insuredName: "Old Salt Co",
  provider: "Bygone Mutual",
  policyNumber: "BM-7",
  effectiveDate: "2010-01-01",
  expiryDate: "2011-01-01",
};

// `extra` handlers are registered FIRST so they take precedence (MSW resolves the earliest
// matching runtime handler). The default /auth/me is logged in.
function mountHandlers(extra: Parameters<typeof server.use> = []) {
  server.use(
    ...extra,
    http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([current, expired])),
  );
}

describe("MyInsurance", () => {
  it("lists policies and badges an expired one", async () => {
    mountHandlers();
    renderWithProviders(<MyInsurance />, {
      route: "/account/insurance",
      routes: [{ path: "/account/insurance", element: <MyInsurance /> }],
    });

    expect(await screen.findByText("Jane Mariner")).toBeInTheDocument();
    expect(screen.getByText("Old Salt Co")).toBeInTheDocument();
    // The expired policy gets the "Expired" badge; the current one does not.
    expect(screen.getByText("Expired")).toBeInTheDocument();
  });

  it("add: empty insured name shows a field error, then a valid submit POSTs and returns to the list", async () => {
    const created = {
      id: "p3",
      insuredName: "New Co",
      provider: "",
      policyNumber: "",
      effectiveDate: null,
      expiryDate: null,
    };
    let saved = false;
    mountHandlers([
      http.post("*/api/v1/insurance-policies", () => {
        saved = true;
        return HttpResponse.json(created, { status: 200 });
      }),
      http.get("*/api/v1/insurance-policies/mine", () =>
        HttpResponse.json(saved ? [current, expired, created] : [current, expired]),
      ),
    ]);

    const { user } = renderWithProviders(<MyInsurance />, {
      route: "/account/insurance",
      routes: [{ path: "/account/insurance", element: <MyInsurance /> }],
    });

    await screen.findByRole("button", { name: /add a policy/i });
    await user.click(screen.getByRole("button", { name: /add a policy/i }));

    // Submit with empty insured name → inline field error.
    await user.click(await screen.findByRole("button", { name: /add policy/i }));
    expect(await screen.findByText(/insured name is required/i)).toBeInTheDocument();

    // Fill it → POST fires → back to the list showing the new policy.
    await user.type(screen.getByPlaceholderText(/jane mariner/i), "New Co");
    await user.click(screen.getByRole("button", { name: /add policy/i }));

    expect(await screen.findByText("New Co")).toBeInTheDocument();
  });

  it("edit: autosaves on blur, validates dates inline, and Done returns to the list", async () => {
    let putBody: { insuredName?: string } | null = null;
    let puts = 0;
    let updated = false;
    mountHandlers([
      http.put("*/api/v1/insurance-policies/p1", async ({ request }) => {
        puts++;
        putBody = (await request.json()) as typeof putBody;
        updated = true;
        return HttpResponse.json({ ...current, insuredName: "Jane Renamed" }, { status: 200 });
      }),
      http.get("*/api/v1/insurance-policies/mine", () =>
        HttpResponse.json(updated ? [{ ...current, insuredName: "Jane Renamed" }, expired] : [current, expired]),
      ),
    ]);

    const { user } = renderWithProviders(<MyInsurance />, {
      route: "/account/insurance",
      routes: [{ path: "/account/insurance", element: <MyInsurance /> }],
    });

    await screen.findByText("Jane Mariner");
    // Open the first policy (Jane Mariner) for editing.
    await user.click(screen.getAllByRole("button", { name: /edit/i })[0]);
    expect(screen.queryByRole("button", { name: /save changes/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();

    const nameInput = (await screen.findByDisplayValue("Jane Mariner")) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Jane Renamed");
    await user.tab();

    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody!.insuredName).toBe("Jane Renamed");
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();

    // Invalid expiry date shows inline error without sending PUT and keeps Done open.
    const expiry = document.getElementById("policy-expiryDate") as HTMLInputElement;
    await user.clear(expiry);
    await user.type(expiry, "2024-01-01");
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText(/expiry date must be on or after/i)).toBeInTheDocument();
    expect(puts).toBe(1);
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();

    // Restore valid expiry date and click Done -> flushes and returns to list.
    await user.clear(expiry);
    await user.type(expiry, "2099-01-01");
    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(await screen.findByText("Jane Renamed")).toBeInTheDocument();
    expect(puts).toBe(2);
  });

  it("delete: confirms, calls DELETE, and the row disappears", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    let deleted = false;
    mountHandlers([
      http.delete("*/api/v1/insurance-policies/p2", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("*/api/v1/insurance-policies/mine", () =>
        HttpResponse.json(deleted ? [current] : [current, expired]),
      ),
    ]);

    const { user } = renderWithProviders(<MyInsurance />, {
      route: "/account/insurance",
      routes: [{ path: "/account/insurance", element: <MyInsurance /> }],
    });

    await screen.findByText("Old Salt Co");
    // The expired policy (Old Salt Co) is the second row → its Delete button.
    await user.click(screen.getAllByRole("button", { name: /delete/i })[1]);

    expect(confirmSpy).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Old Salt Co")).not.toBeInTheDocument());
    confirmSpy.mockRestore();
  });

  it("archive view: shows removed policies and restores one back to active", async () => {
    const archivedExpired = { ...expired, removedAt: "2026-12-09T18:00:00Z" };
    let restored = false;
    mountHandlers([
      http.get("*/api/v1/insurance-policies/mine", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("archived") === "true") {
          return HttpResponse.json(restored ? [] : [archivedExpired]);
        }
        return HttpResponse.json(restored ? [current, expired] : [current]);
      }),
      http.post("*/api/v1/insurance-policies/p2/restore", () => {
        restored = true;
        return HttpResponse.json(expired, { status: 200 });
      }),
    ]);

    const { user } = renderWithProviders(<MyInsurance />, {
      route: "/account/insurance",
      routes: [{ path: "/account/insurance", element: <MyInsurance /> }],
    });

    await screen.findByText("Jane Mariner");
    expect(screen.queryByText("Old Salt Co")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Archived" }));
    expect(await screen.findByText("Old Salt Co")).toBeInTheDocument();
    expect(screen.getByText(/Removed /)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("No archived insurance policies.")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Active" }));
    expect(await screen.findByText("Old Salt Co")).toBeInTheDocument();
  });

  it("validates effective date must be on or before expiry", async () => {
    mountHandlers();
    const { user } = renderWithProviders(<MyInsurance />, {
      route: "/account/insurance",
      routes: [{ path: "/account/insurance", element: <MyInsurance /> }],
    });

    await screen.findByRole("button", { name: /add a policy/i });
    await user.click(screen.getByRole("button", { name: /add a policy/i }));

    await user.type(screen.getByPlaceholderText(/jane mariner/i), "Range Co");
    const effective = document.getElementById("policy-effectiveDate") as HTMLInputElement;
    const expiry = document.getElementById("policy-expiryDate") as HTMLInputElement;
    await user.type(effective, "2025-06-01");
    await user.type(expiry, "2025-01-01");

    await user.click(screen.getByRole("button", { name: /add policy/i }));
    expect(await screen.findByText(/expiry date must be on or after/i)).toBeInTheDocument();
  });
});
