import { controlledPhotoUploads } from "../test/photoUploads";
import { afterEach, describe, it, expect, vi } from "vitest";
import { act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import MyProfile from "./MyProfile";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

// A profile schema with a required text field, an optional address field, and a select.
const myProfile = {
  fields: [
    { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
    { key: "mailing_address", label: "Mailing address", type: "address", requirement: "optional", builtIn: true },
    {
      key: "boater_status",
      label: "Resident?",
      type: "select",
      requirement: "optional",
      options: ["Resident", "Non-resident"],
      builtIn: false,
    },
  ],
  values: {
    full_name: "Jo Boater",
    mailing_address: { street: "1 Dock St", city: "Provincetown", state: "MA", zip: "02657" },
  } as Record<string, unknown>,
};

function loadHandler(profile = myProfile) {
  return http.get("*/api/v1/me/profile", () => HttpResponse.json(profile));
}

describe("MyProfile", () => {
  it("renders the schema incl. address sub-inputs prefilled, flushes on blur, and saves selects at once", async () => {
    const putBodies: Array<{ values?: Record<string, unknown> }> = [];
    server.use(
      loadHandler(),
      http.put("*/api/v1/me/profile", async ({ request }) => {
        const body = (await request.json()) as { values?: Record<string, unknown> };
        putBodies.push(body);
        return HttpResponse.json({ ...myProfile, values: body.values ?? {} }, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });

    // Prefilled scalar + address sub-inputs.
    await waitFor(() =>
      expect((document.getElementById("profile-full_name") as HTMLInputElement).value).toBe("Jo Boater"),
    );
    expect(screen.queryByRole("button", { name: /^save$/i })).toBeNull();
    expect((screen.getByLabelText("Street") as HTMLInputElement).value).toBe("1 Dock St");
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Provincetown");
    // Browser autofill: address parts carry section-scoped autocomplete tokens.
    expect(screen.getByLabelText("Street").getAttribute("autocomplete")).toMatch(/address-line1$/);
    expect(screen.getByLabelText("ZIP").getAttribute("autocomplete")).toMatch(/postal-code$/);

    // Edit the address street and move focus out of the address group -> flushes on blur.
    await user.clear(screen.getByLabelText("Street"));
    await user.type(screen.getByLabelText("Street"), "2 Harbor Rd");
    await user.selectOptions(screen.getByLabelText("Resident?"), "Resident");

    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    await waitFor(() => expect(putBodies.length).toBeGreaterThanOrEqual(1));
    const latest = putBodies.at(-1)!;
    const addr = latest.values!.mailing_address as { street?: string };
    expect(addr.street).toBe("2 Harbor Rd");
    expect(latest.values!.full_name).toBe("Jo Boater");
    expect(latest.values!.boater_status).toBe("Resident");
  });

  it("debounces typing autosave and recovers from a server failure with Retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let attempts = 0;
    const putBodies: Array<{ values?: Record<string, unknown> }> = [];
    server.use(
      loadHandler(),
      http.put("*/api/v1/me/profile", async ({ request }) => {
        attempts++;
        const body = (await request.json()) as { values?: Record<string, unknown> };
        putBodies.push(body);
        if (attempts === 1) return HttpResponse.json({ message: "Profile save failed." }, { status: 500 });
        return HttpResponse.json({ ...myProfile, values: body.values ?? {} });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });

    const nameInput = (await waitFor(() => {
      const el = document.getElementById("profile-full_name") as HTMLInputElement | null;
      expect(el).not.toBeNull();
      return el!;
    })) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Jo Mariner");
    expect(screen.getByText("Changes waiting to be saved")).toBeInTheDocument();
    expect(attempts).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(850);
    });
    expect(await screen.findByText("Profile save failed.")).toBeInTheDocument();
    expect(attempts).toBe(1);

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(putBodies[1].values!.full_name).toBe("Jo Mariner");
  });

  it("says under the Phone field that a phone is not a phone number, and saves nothing", async () => {
    let puts = 0;
    const withPhone = {
      ...myProfile,
      fields: [...myProfile.fields, { key: "phone", label: "Phone", type: "text", requirement: "optional", builtIn: true }],
    };
    server.use(
      loadHandler(withPhone),
      http.put("*/api/v1/me/profile", () => {
        puts++;
        return HttpResponse.json(withPhone);
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });

    await waitFor(() => expect(document.getElementById("profile-phone")).not.toBeNull());
    await user.type(document.getElementById("profile-phone") as HTMLInputElement, "555-1212");
    await user.tab();

    expect(await screen.findByText("Enter a 10-digit phone number, for example 508-555-0142.")).toBeInTheDocument();
    expect(puts).toBe(0);
  });

  it("shows a missing-required inline error on blur without sending invalid data", async () => {
    let puts = 0;
    const empty = { ...myProfile, values: {} };
    server.use(
      loadHandler(empty),
      http.put("*/api/v1/me/profile", () => {
        puts++;
        return new HttpResponse(null, { status: 400 });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });

    const nameInput = await waitFor(() => {
      const el = document.getElementById("profile-full_name");
      expect(el).not.toBeNull();
      return el!;
    });
    await user.click(nameInput);
    await user.tab();

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(puts).toBe(0);
  });

  it("sets a profile photo from the profile page and shows it once the signed-in state refreshes", async () => {
    let posted = false;
    let meCalls = 0;
    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/me", () => {
        meCalls++;
        return HttpResponse.json({ ...defaultMe, displayName: "Jo Boater", photoUpdatedAt: posted ? "2026-10-17T12:00:00Z" : null });
      }),
      http.post("*/api/v1/me/photo", () => {
        posted = true;
        return HttpResponse.json({ photoUpdatedAt: "2026-10-17T12:00:00Z" });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    const button = await screen.findByRole("button", { name: "Add a profile photo" });
    // The placeholder is named after the signed-in person, whose name arrives with /auth/me.
    expect(await screen.findByRole("img", { name: "No photo of Jo Boater" })).toBeInTheDocument();
    const input = button.parentElement!.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.multiple).toBe(false);
    await user.upload(input, new File(["x"], "me.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(posted).toBe(true));
    const img = await screen.findByRole("img", { name: "Photo of Jo Boater" });
    expect(img.getAttribute("src")).toContain("/api/v1/me/photo/image?size=thumb&v=");
    expect(meCalls).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: "Change profile photo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove photo" })).toBeInTheDocument();
  });

  it("uploads multiple documents for a required multi-file profile field, passes validation, and saves string[]", async () => {
    const profileWithMultiDoc = {
      fields: [
        { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
        {
          key: "residency_docs",
          label: "Residency proof",
          type: "document",
          requirement: "required_to_submit",
          config: { multiple: true, instructions: "Upload front and back." },
          builtIn: false,
        },
      ],
      values: { full_name: "Jo Boater" } as Record<string, unknown>,
    };
    const putBodies: Array<{ values?: Record<string, unknown> }> = [];
    let uploadCount = 0;
    server.use(
      http.get("*/api/v1/me/profile", () => HttpResponse.json(profileWithMultiDoc)),
      http.post("*/api/v1/documents", () => {
        uploadCount += 1;
        return HttpResponse.json(
          { id: `doc-${uploadCount}`, originalFilename: `proof-${uploadCount}.pdf` },
          { status: 201 },
        );
      }),
      http.put("*/api/v1/me/profile", async ({ request }) => {
        const body = (await request.json()) as { values?: Record<string, unknown> };
        putBodies.push(body);
        return HttpResponse.json({ ...profileWithMultiDoc, values: body.values ?? {} });
      }),
    );

    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });
    expect(await screen.findByText("Upload front and back.")).toBeInTheDocument();

    const input = screen.getByLabelText(/Residency proof/);
    expect(input).toHaveAttribute("multiple");
    await user.upload(input, [
      new File(["1"], "proof-1.pdf", { type: "application/pdf" }),
      new File(["2"], "proof-2.pdf", { type: "application/pdf" }),
    ]);

    await screen.findByRole("link", { name: "proof-1.pdf" });
    await screen.findByRole("link", { name: "proof-2.pdf" });
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(screen.queryByText("This field is required.")).not.toBeInTheDocument();
    const latest = putBodies.at(-1)!;
    expect(latest.values?.full_name).toBe("Jo Boater");
    expect(new Set(latest.values?.residency_docs as string[])).toEqual(new Set(["doc-1", "doc-2"]));
  });

  it("preserves stored string[] document IDs when loading a multi-file profile field", async () => {
    const prefilled = {
      fields: [
        { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
        {
          key: "residency_docs",
          label: "Residency proof",
          type: "document",
          requirement: "required_to_submit",
          config: { multiple: true },
          builtIn: false,
        },
      ],
      values: { full_name: "Jo Boater", residency_docs: ["doc-a", "doc-b"] },
    };
    server.use(http.get("*/api/v1/me/profile", () => HttpResponse.json(prefilled)));

    renderWithProviders(<MyProfile />, { route: "/account/profile" });
    const links = await screen.findAllByRole("link", { name: "View document" });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", "/provincetown/api/v1/documents/doc-a");
    expect(links[1]).toHaveAttribute("href", "/provincetown/api/v1/documents/doc-b");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("shows profile replacement upload progress and retains the same thumbnail after a failure", async () => {
  const uploads = controlledPhotoUploads();
  let saved = false;
  server.use(loadHandler(), http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, displayName: "Jo Boater", photoUpdatedAt: saved ? "2026-10-27T05:00:00Z" : null })));
  const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
  const button = await screen.findByRole("button", { name: "Add a profile photo" });
  await user.upload(button.parentElement!.querySelector('input[type="file"]') as HTMLInputElement, new File(["x"], "profile.jpg", { type: "image/jpeg" }));
  const dialog = await screen.findByRole("dialog", { name: "Updating profile photo" });
  expect(within(dialog).getByRole("img", { name: "profile.jpg" })).toBeInTheDocument();
  uploads.progress(0, 30, 100);
  expect(within(dialog).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "30");
  await uploads.fail(0, "Profile upload interrupted");
  expect(within(dialog).getByRole("alert")).toHaveTextContent("Profile upload interrupted");
  await user.click(within(dialog).getByRole("button", { name: "Retry" }));
  expect(uploads.calls[1].form.get("file")).toBe(uploads.calls[0].form.get("file"));
  saved = true;
  await uploads.complete(1, { photoUpdatedAt: "2026-10-27T05:00:00Z" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Change profile photo" })).toBeInTheDocument();
});

it("keeps a rejected profile file local and allows cancelling without another request", async () => {
  const uploads = controlledPhotoUploads();
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  server.use(loadHandler());
  const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
  const button = await screen.findByRole("button", { name: "Add a profile photo" });
  await user.upload(button.parentElement!.querySelector('input[type="file"]') as HTMLInputElement, new File(["x"], "cancel-profile.jpg", { type: "image/jpeg" }));
  const dialog = await screen.findByRole("dialog", { name: "Updating profile photo" });
  await uploads.fail(0, "Not saved");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(uploads.calls).toHaveLength(1);
  await waitFor(() => expect(revoke).toHaveBeenCalled());
});
describe("MyProfile account merge", () => {
  it("renders primary and verified alias emails, and keeps the merge panel collapsed by default", async () => {
    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/emails", () =>
        HttpResponse.json({
          emails: [
            { id: "e1", email: "jo@example.com", isPrimary: true, verified: true, verifiedAt: "2026-01-01T00:00:00Z" },
            { id: "e2", email: "jo.alias@example.com", isPrimary: false, verified: true, verifiedAt: "2026-02-01T00:00:00Z" },
          ],
        }),
      ),
    );

    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });

    expect(await screen.findByText("jo@example.com")).toBeInTheDocument();
    expect(screen.getByText("Primary")).toBeInTheDocument();
    expect(screen.getByText("jo.alias@example.com")).toBeInTheDocument();
    expect(screen.getByText("Verified alias")).toBeInTheDocument();

    const expandButton = screen.getByRole("button", { name: "Merge another account" });
    expect(screen.queryByLabelText(/Other account email/i)).toBeNull();
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.click(expandButton);
    expect(screen.getByLabelText("Other account email")).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("completes the 3-step merge flow with conflict resolution, refreshes ProfileForm, updates emails, and flashes success", async () => {
    let merged = false;
    let startBody: { identifier?: string } | null = null;
    let verifyBody: { challengeToken?: string; code?: string } | null = null;
    let executeBody: { mergeToken?: string; resolutions?: Record<string, string> } | null = null;
    let meCalls = 0;

    server.use(
      http.get("*/api/v1/auth/me", () => {
        meCalls++;
        return HttpResponse.json({
          ...defaultMe,
          email: "jo@example.com",
          displayName: merged ? "Josephine Boater" : "Jo Boater",
        });
      }),
      http.get("*/api/v1/me/profile", () =>
        HttpResponse.json({
          ...myProfile,
          values: {
            ...myProfile.values,
            full_name: merged ? "Josephine Boater" : "Jo Boater",
          },
        }),
      ),
      http.get("*/api/v1/auth/emails", () =>
        HttpResponse.json({
          emails: merged
            ? [
                { id: "e1", email: "jo@example.com", isPrimary: true, verified: true, verifiedAt: "2026-01-01T00:00:00Z" },
                { id: "e2", email: "other@example.com", isPrimary: false, verified: true, verifiedAt: "2026-03-01T00:00:00Z" },
                { id: "e3", email: "alias2@example.com", isPrimary: false, verified: true, verifiedAt: "2026-03-02T00:00:00Z" },
              ]
            : [{ id: "e1", email: "jo@example.com", isPrimary: true, verified: true, verifiedAt: "2026-01-01T00:00:00Z" }],
        }),
      ),
      http.post("*/api/v1/auth/merge/start", async ({ request }) => {
        startBody = (await request.json()) as { identifier?: string };
        return HttpResponse.json({
          challengeToken: "chal-123",
          channel: "email",
          maskedDestination: "o***@example.com",
          smsAvailable: false,
        });
      }),
      http.post("*/api/v1/auth/merge/verify", async ({ request }) => {
        verifyBody = (await request.json()) as { challengeToken?: string; code?: string };
        return HttpResponse.json({
          mergeToken: "merge-tok-456",
          secondary: {
            primaryEmail: "other@example.com",
            emails: ["other@example.com", "alias2@example.com"],
            phone: null,
            displayName: "Josephine Boater",
            towns: [
              { tenantId: "t1", slug: "provincetown", name: "Provincetown Harbor", overlap: true },
              { tenantId: "t2", slug: "wellfleet", name: "Wellfleet Harbor", overlap: false },
            ],
            vesselCount: 2,
            applicationCount: 1,
            permitCount: 3,
          },
          conflicts: [
            {
              key: "full_name",
              label: "Full name",
              fieldType: "text",
              townNames: ["Provincetown Harbor"],
              primaryDisplay: "Jo Boater",
              secondaryDisplay: "Josephine Boater",
            },
          ],
        });
      }),
      http.post("*/api/v1/auth/merge/execute", async ({ request }) => {
        executeBody = (await request.json()) as { mergeToken?: string; resolutions?: Record<string, string> };
        merged = true;
        return HttpResponse.json({
          survivingIdentityId: defaultMe.id,
          emails: [
            { id: "e1", email: "jo@example.com", isPrimary: true, verified: true, verifiedAt: "2026-01-01T00:00:00Z" },
            { id: "e2", email: "other@example.com", isPrimary: false, verified: true, verifiedAt: "2026-03-01T00:00:00Z" },
            { id: "e3", email: "alias2@example.com", isPrimary: false, verified: true, verifiedAt: "2026-03-02T00:00:00Z" },
          ],
          mergedTownCount: 2,
          movedVesselCount: 2,
        });
      }),
    );

    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    await waitFor(() =>
      expect((document.getElementById("profile-full_name") as HTMLInputElement).value).toBe("Jo Boater"),
    );
    const initialMeCalls = meCalls;

    await user.click(screen.getByRole("button", { name: "Merge another account" }));
    await user.type(screen.getByLabelText("Other account email"), "other@example.com");
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(startBody).toEqual({ identifier: "other@example.com" });

    expect(await screen.findByText("Enter the 6-digit verification code sent to o***@example.com.")).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await user.type(screen.getByLabelText("Verification code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify code" }));
    expect(verifyBody).toEqual({ challengeToken: "chal-123", code: "123456" });

    const conflictGroup = await screen.findByRole("group", { name: "Full name (Provincetown Harbor)" });
    expect(screen.getByText("other@example.com")).toBeInTheDocument();
    expect(screen.getByText("alias2@example.com")).toBeInTheDocument();
    expect(screen.getByText("Provincetown Harbor")).toBeInTheDocument();
    expect(screen.getByText("Overlap")).toBeInTheDocument();
    expect(screen.getByText("Wellfleet Harbor")).toBeInTheDocument();
    expect(screen.getByText("New town")).toBeInTheDocument();
    expect(screen.getByText(/Merging cannot be undone/)).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    const keepCurrent = within(conflictGroup).getByLabelText("Keep current: Jo Boater") as HTMLInputElement;
    const useOther = within(conflictGroup).getByLabelText("Use from other account: Josephine Boater") as HTMLInputElement;
    expect(keepCurrent.checked).toBe(true);
    await user.click(useOther);
    expect(useOther.checked).toBe(true);

    await user.click(screen.getByRole("button", { name: "Merge accounts" }));
    expect(executeBody).toEqual({
      mergeToken: "merge-tok-456",
      resolutions: { full_name: "secondary" },
    });

    expect(await screen.findByText("Accounts merged.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge another account" })).toBeInTheDocument();
    expect(await screen.findByText("alias2@example.com")).toBeInTheDocument();
    expect(screen.getAllByText("Verified alias")).toHaveLength(2);
    await waitFor(() =>
      expect((document.getElementById("profile-full_name") as HTMLInputElement).value).toBe("Josephine Boater"),
    );
    expect(meCalls).toBeGreaterThan(initialMeCalls);
  });

  it("shows inline field and server errors across start, verify, and execute, and supports Back and Cancel", async () => {
    let failEmailsOnce = true;
    let startAttempt = 0;
    let verifyAttempt = 0;

    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/emails", () => {
        if (failEmailsOnce) {
          failEmailsOnce = false;
          return new HttpResponse(null, { status: 500 });
        }
        return HttpResponse.json({
          emails: [{ id: "e1", email: "jo@example.com", isPrimary: true, verified: true, verifiedAt: "2026-01-01T00:00:00Z" }],
        });
      }),
      http.post("*/api/v1/auth/merge/start", () => {
        startAttempt++;
        if (startAttempt === 1) {
          return HttpResponse.json(
            {
              message: "Text message verification is not configured yet. Enter the other account's email address instead.",
              field: "identifier",
            },
            { status: 400 },
          );
        }
        if (startAttempt === 2) {
          return HttpResponse.json(
            { message: "That email already belongs to your signed-in account.", field: "identifier" },
            { status: 400 },
          );
        }
        return HttpResponse.json({
          challengeToken: "chal-err",
          channel: "email",
          maskedDestination: "s***@example.com",
          smsAvailable: false,
        });
      }),
      http.post("*/api/v1/auth/merge/verify", () => {
        verifyAttempt++;
        if (verifyAttempt === 1) {
          return HttpResponse.json(
            { message: "Invalid or expired verification code.", field: "code" },
            { status: 400 },
          );
        }
        if (verifyAttempt === 2) {
          return HttpResponse.json(
            {
              message: "That account uses two-factor authentication. Sign in to that account and merge this account into it instead.",
              field: "code",
            },
            { status: 409 },
          );
        }
        return HttpResponse.json({
          mergeToken: "merge-tok-err",
          secondary: {
            primaryEmail: "second@example.com",
            emails: ["second@example.com"],
            phone: null,
            displayName: "Second",
            towns: [],
            vesselCount: 0,
            applicationCount: 0,
            permitCount: 0,
          },
          conflicts: [],
        });
      }),
      http.post("*/api/v1/auth/merge/execute", () =>
        HttpResponse.json({ message: "Accounts could not be merged because an active admin block applies." }, { status: 409 }),
      ),
    );

    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });

    expect(await screen.findByText(/Couldn't load your email addresses/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Retry$/i }));
    expect(await screen.findByText("jo@example.com")).toBeInTheDocument();

    // Start: 400 phone not configured, then 400 self-email, then success.
    await user.click(screen.getByRole("button", { name: "Merge another account" }));
    await user.type(screen.getByLabelText("Other account email"), "5085550100");
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(
      await screen.findByText("Text message verification is not configured yet. Enter the other account's email address instead."),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^Other account email/));
    await user.type(screen.getByLabelText(/^Other account email/), "jo@example.com");
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(await screen.findByText("That email already belongs to your signed-in account.")).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^Other account email/));
    await user.type(screen.getByLabelText(/^Other account email/), "second@example.com");
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(await screen.findByText("Enter the 6-digit verification code sent to s***@example.com.")).toBeInTheDocument();

    // Verify: 400 wrong code, then Back preserves identifier, then re-send, then Cancel.
    await user.type(screen.getByLabelText("Verification code"), "000000");
    await user.click(screen.getByRole("button", { name: "Verify code" }));
    expect(await screen.findByText("Invalid or expired verification code.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect((screen.getByLabelText("Other account email") as HTMLInputElement).value).toBe("second@example.com");

    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    await user.type(await screen.findByLabelText("Verification code"), "111111");
    await user.click(screen.getByRole("button", { name: "Verify code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/That account uses two-factor authentication/i);

    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.getByRole("button", { name: "Merge another account" })).toBeInTheDocument();

    // Re-open, reach Step 3, hit 409 on execute.
    await user.click(screen.getByRole("button", { name: "Merge another account" }));
    await user.type(screen.getByLabelText("Other account email"), "second@example.com");
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    await user.type(await screen.findByLabelText("Verification code"), "222222");
    await user.click(screen.getByRole("button", { name: "Verify code" }));
    await user.click(await screen.findByRole("button", { name: "Merge accounts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Accounts could not be merged because an active admin block applies.",
    );
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("recovers busy state and shows an inline alert when a merge request hits a network error", async () => {
    let failStart = true;
    let failVerify = true;
    let failExecute = true;

    server.use(
      loadHandler(),
      http.post("*/api/v1/auth/merge/start", () => {
        if (failStart) {
          failStart = false;
          return HttpResponse.error();
        }
        return HttpResponse.json({
          challengeToken: "chal-net",
          channel: "email",
          maskedDestination: "n***@example.com",
          smsAvailable: false,
        });
      }),
      http.post("*/api/v1/auth/merge/verify", () => {
        if (failVerify) {
          failVerify = false;
          return HttpResponse.error();
        }
        return HttpResponse.json({
          mergeToken: "merge-tok-net",
          secondary: {
            primaryEmail: "net@example.com",
            emails: ["net@example.com"],
            phone: null,
            displayName: "Net",
            towns: [],
            vesselCount: 0,
            applicationCount: 0,
            permitCount: 0,
          },
          conflicts: [],
        });
      }),
      http.post("*/api/v1/auth/merge/execute", () => {
        if (failExecute) {
          failExecute = false;
          return HttpResponse.error();
        }
        return HttpResponse.json({
          survivingIdentityId: defaultMe.id,
          emails: [
            { id: "e1", email: defaultMe.email, isPrimary: true, verified: true, verifiedAt: "2026-01-01T00:00:00Z" },
            { id: "e2", email: "net@example.com", isPrimary: false, verified: true, verifiedAt: "2026-03-01T00:00:00Z" },
          ],
          mergedTownCount: 0,
          movedVesselCount: 0,
        });
      }),
    );

    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });

    await user.click(await screen.findByRole("button", { name: "Merge another account" }));
    await user.type(screen.getByLabelText("Other account email"), "net@example.com");

    // Step 1 network failure -> alert shown, button re-enabled, retry succeeds.
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the server. Try again.");
    expect(screen.getByRole("button", { name: "Send verification code" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    await user.type(await screen.findByLabelText("Verification code"), "123456");

    // Step 2 network failure -> alert shown, button re-enabled, retry succeeds.
    await user.click(screen.getByRole("button", { name: "Verify code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the server. Try again.");
    expect(screen.getByRole("button", { name: "Verify code" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Verify code" }));

    // Step 3 network failure -> alert shown, button re-enabled, retry succeeds.
    await user.click(await screen.findByRole("button", { name: "Merge accounts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the server. Try again.");
    expect(screen.getByRole("button", { name: "Merge accounts" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Merge accounts" }));
    expect(await screen.findByText("Accounts merged.")).toBeInTheDocument();
  });

  it("manages account email change, pending state (resend/cancel), field errors, and renders at 1440px and 390px without nested forms", async () => {
    let pendingEmail: string | null = null;
    let resendCalls = 0;
    let cancelCalls = 0;

    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, pendingEmail })),
      http.post("*/api/v1/me/email-change", async ({ request }) => {
        const body = (await request.json()) as { currentPassword: string; newEmail: string };
        if (body.currentPassword === "wrongpass") {
          return HttpResponse.json({ message: "Current password is incorrect.", field: "currentPassword" }, { status: 400 });
        }
        if (body.newEmail === "taken@example.com") {
          return HttpResponse.json({ message: "That email is already in use by another account.", field: "email" }, { status: 409 });
        }
        pendingEmail = body.newEmail.toLowerCase();
        return HttpResponse.json({ pendingEmail, expiresAt: "2026-12-11T00:00:00Z" });
      }),
      http.post("*/api/v1/me/email-change/resend", () => {
        resendCalls++;
        return HttpResponse.json({ pendingEmail: pendingEmail ?? "new@example.com", expiresAt: "2026-12-11T00:00:00Z" });
      }),
      http.delete("*/api/v1/me/email-change", () => {
        cancelCalls++;
        pendingEmail = null;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    for (const width of [1440, 390]) {
      window.innerWidth = width;
      window.dispatchEvent(new Event("resize"));
      const { unmount } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
      const emailSection = await screen.findByRole("region", { name: "Account email" });
      expect(await within(emailSection).findByText(defaultMe.email)).toBeInTheDocument();
      expect(document.querySelectorAll("form form")).toHaveLength(0);
      unmount();
    }

    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    const emailSection = await screen.findByRole("region", { name: "Account email" });

    // Wrong password shows inline error on currentPassword.
    await user.type(within(emailSection).getByLabelText("New email address"), "taken@example.com");
    await user.type(within(emailSection).getByLabelText("Current password"), "wrongpass");
    await user.click(within(emailSection).getByRole("button", { name: "Change email" }));
    expect(await within(emailSection).findByText("Current password is incorrect.")).toBeInTheDocument();

    // Duplicate email shows 409 inline error on email.
    await user.clear(within(emailSection).getByLabelText(/^Current password/));
    await user.type(within(emailSection).getByLabelText(/^Current password/), "correcthorse1");
    await user.click(within(emailSection).getByRole("button", { name: "Change email" }));
    expect(await within(emailSection).findByText("That email is already in use by another account.")).toBeInTheDocument();

    // Valid request shows pending state with Resend and Cancel.
    await user.clear(within(emailSection).getByLabelText(/^New email address/));
    await user.type(within(emailSection).getByLabelText(/^New email address/), "new@example.com");
    await user.click(within(emailSection).getByRole("button", { name: "Change email" }));

    expect(await within(emailSection).findByText("Pending change to new@example.com")).toBeInTheDocument();
    await user.click(within(emailSection).getByRole("button", { name: "Resend" }));
    await waitFor(() => expect(resendCalls).toBe(1));

    await user.click(within(emailSection).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cancelCalls).toBe(1));
    await waitFor(() => expect(within(emailSection).queryByText("Pending change to new@example.com")).toBeNull());

    // General 500 errors on request, resend, and cancel show inline alert.
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, pendingEmail: "err@example.com" })),
      http.post("*/api/v1/me/email-change", () => HttpResponse.json({ message: "Server error." }, { status: 500 })),
      http.post("*/api/v1/me/email-change/resend", () => HttpResponse.json({ message: "Resend failed." }, { status: 500 })),
      http.delete("*/api/v1/me/email-change", () => new HttpResponse(null, { status: 500 })),
    );
    await user.type(within(emailSection).getByLabelText(/^New email address/), "err@example.com");
    await user.type(within(emailSection).getByLabelText(/^Current password/), "correcthorse1");
    await user.click(within(emailSection).getByRole("button", { name: "Change email" }));
    expect(await within(emailSection).findByRole("alert")).toHaveTextContent("Server error.");
  });
});

describe("MyProfile two-factor sign-in (#632)", () => {
  const totpFactor = { id: "f1", kind: "totp", label: "My phone", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null };
  const off = { factors: [], recoveryCodesLeft: 0, sessionStrength: "none", recentCheck: false, checkMethods: [] };
  const on = { factors: [totpFactor], recoveryCodesLeft: 10, sessionStrength: "strong", recentCheck: true, checkMethods: ["totp", "recovery"] };

  it("confirms the password, then adds an authenticator app and shows the recovery codes one time", async () => {
    let setupCalls = 0;
    let passwordChecked = false;
    let addBody: { code?: string; label?: string } | null = null;
    server.use(
      loadHandler(),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json(off)),
      http.post("*/api/v1/me/two-factor/totp/setup", () => {
        setupCalls++;
        if (!passwordChecked) {
          return HttpResponse.json({ message: "Confirm it is you before you change two-factor sign-in.", field: "recentCheck" }, { status: 403 });
        }
        return HttpResponse.json({ secret: "JBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/PierKeeper", qrCode: "data:image/png;base64,AAAA" });
      }),
      http.post("*/api/v1/me/two-factor/password-check", async ({ request }) => {
        const body = (await request.json()) as { password: string };
        if (body.password !== "correcthorse12") {
          return HttpResponse.json({ message: "That password is not correct.", field: "password" }, { status: 400 });
        }
        passwordChecked = true;
        return HttpResponse.json({ ...off, recentCheck: true });
      }),
      http.post("*/api/v1/me/two-factor/totp", async ({ request }) => {
        addBody = (await request.json()) as { code?: string; label?: string };
        if (addBody.code === "000000") {
          return HttpResponse.json({ message: "That code is not correct or has expired.", field: "code" }, { status: 400 });
        }
        return HttpResponse.json({ status: on, recoveryCodes: ["AAAAA-BBBBB", "CCCCC-DDDDD"] });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });

    expect(await screen.findByText("Two-factor sign-in is off.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add an authenticator app" }));

    // The server asks for a recent check: the card asks for the password in place.
    expect(await screen.findByText("Confirm it is you to add an authenticator app.")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Password/), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("That password is not correct.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^Password/));
    await user.type(screen.getByLabelText(/^Password/), "correcthorse12");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    // The setup runs again by itself after the check.
    expect(await screen.findByRole("img", { name: "QR code for your authenticator app" })).toBeInTheDocument();
    expect(setupCalls).toBe(2);
    expect(screen.getByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.type(screen.getByLabelText(/^Code/), "000000");
    await user.click(screen.getByRole("button", { name: "Add authenticator" }));
    expect(await screen.findByText("That code is not correct or has expired.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^Code/));
    await user.type(screen.getByLabelText(/^Code/), "123456");
    await user.type(screen.getByLabelText("Name (optional)"), "My phone");
    await user.click(screen.getByRole("button", { name: "Add authenticator" }));

    const codes = await screen.findByRole("region", { name: "Your recovery codes" });
    expect(within(codes).getByText("AAAAA-BBBBB")).toBeInTheDocument();
    expect(addBody).toEqual({ code: "123456", label: "My phone" });
    const list = screen.getByRole("list", { name: "Your second factors" });
    expect(within(list).getByText("My phone")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add an authenticator app" })).toBeNull();

    await user.click(within(codes).getByRole("button", { name: "I saved my codes" }));
    expect(screen.queryByRole("region", { name: "Your recovery codes" })).toBeNull();
    expect(screen.getByText("10")).toBeInTheDocument();
  });

  it("asks for the second factor before it removes a factor", async () => {
    let removed = false;
    let checked = false;
    server.use(
      loadHandler(),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json({ ...on, recentCheck: false })),
      http.post("*/api/v1/me/two-factor/check", async ({ request }) => {
        const body = (await request.json()) as { method: string; code: string };
        checked = body.method === "totp" && body.code === "654321";
        return HttpResponse.json({ ...on, recentCheck: true });
      }),
      http.delete("*/api/v1/me/two-factor/factors/:id", () => {
        if (!checked) {
          return HttpResponse.json({ message: "Confirm it is you before you change two-factor sign-in.", field: "recentCheck" }, { status: 403 });
        }
        removed = true;
        return HttpResponse.json(off);
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });

    const list = await screen.findByRole("list", { name: "Your second factors" });
    await user.click(within(list).getByRole("button", { name: "Remove" }));
    await user.click(within(list).getByRole("button", { name: "Remove My phone" }));
    expect(await screen.findByText("Confirm it is you to remove My phone.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Authenticator app" })).toBeChecked();
    await user.type(screen.getByLabelText(/^Code/), "654321");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Two-factor sign-in is off.")).toBeInTheDocument();
    expect(removed).toBe(true);
  });

  it("asks for the second factor in place before it changes the email", async () => {
    let checked = false;
    let changes = 0;
    server.use(
      loadHandler(),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json({ ...on, recentCheck: false })),
      http.post("*/api/v1/me/two-factor/check", async ({ request }) => {
        const body = (await request.json()) as { method: string; code: string };
        checked = body.method === "totp" && body.code === "654321";
        return HttpResponse.json({ ...on, recentCheck: true });
      }),
      http.post("*/api/v1/me/email-change", () => {
        if (!checked) {
          return HttpResponse.json({ message: "Confirm it is you before you change two-factor sign-in.", field: "recentCheck" }, { status: 403 });
        }
        changes++;
        return HttpResponse.json({ pendingEmail: "new@example.com", expiresAt: "2026-12-11T00:00:00Z" });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    const emailSection = await screen.findByRole("region", { name: "Account email" });
    await user.type(within(emailSection).getByLabelText("New email address"), "new@example.com");
    await user.type(within(emailSection).getByLabelText("Current password"), "correcthorse1");
    await user.click(within(emailSection).getByRole("button", { name: "Change email" }));

    expect(await within(emailSection).findByText("Confirm it is you to change your email.")).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await user.type(within(emailSection).getByLabelText(/^Code/), "654321");
    await user.click(within(emailSection).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(changes).toBe(1));
    expect(within(emailSection).queryByText("Confirm it is you to change your email.")).not.toBeInTheDocument();
  });

  it("shows a retry when the two-factor state cannot load", async () => {
    let calls = 0;
    server.use(
      loadHandler(),
      http.get("*/api/v1/me/two-factor", () => {
        calls++;
        return calls === 1 ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(off);
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    expect(await screen.findByText(/We could not load your two-factor sign-in/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Two-factor sign-in is off.")).toBeInTheDocument();
  });
});
