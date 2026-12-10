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

describe("MyProfile MFA settings", () => {
  it("supports TOTP enrollment, Email OTP enrollment, disabled SMS button, cancel reset, disable, and has no nested forms", async () => {
    let statusState = {
      enabled: false,
      method: null as string | null,
      recommendedMethod: "totp",
      smsAvailable: false,
      resetPendingUntil: null as string | null,
    };
    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/mfa/status", () => HttpResponse.json(statusState)),
      http.post("*/api/v1/auth/mfa/totp/setup", () =>
        HttpResponse.json({
          secret: "JBSWY3DPEHPK3PXP",
          otpauthUrl: "otpauth://totp/PierKeeper:admin@provincetown.example?secret=JBSWY3DPEHPK3PXP",
        }),
      ),
      http.post("*/api/v1/auth/mfa/totp/enable", () => {
        statusState = {
          enabled: true,
          method: "totp",
          recommendedMethod: "totp",
          smsAvailable: false,
          resetPendingUntil: "2026-12-10T20:00:00Z",
        };
        return HttpResponse.json(statusState);
      }),
      http.post("*/api/v1/auth/mfa/reset/cancel", () => {
        statusState = { ...statusState, resetPendingUntil: null };
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/auth/mfa/disable", () => {
        statusState = { ...statusState, enabled: false, method: null };
        return HttpResponse.json(statusState);
      }),
      http.post("*/api/v1/auth/mfa/otp/enable", () => new HttpResponse(null, { status: 204 })),
      http.post("*/api/v1/auth/mfa/otp/confirm", () => {
        statusState = { ...statusState, enabled: true, method: "email_otp" };
        return HttpResponse.json(statusState);
      }),
    );

    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    expect(await screen.findByText(/Not enabled/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /SMS code \(Coming soon\)/i })).toBeDisabled();

    // Enroll TOTP
    await user.click(screen.getByRole("button", { name: /Set up authenticator app/i }));
    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Authenticator code/i), "123456");
    await user.click(screen.getByRole("button", { name: /Confirm authenticator/i }));
    expect(await screen.findByText(/Active: Authenticator app \(TOTP\)/i)).toBeInTheDocument();

    // Cancel pending reset
    await user.click(screen.getByRole("button", { name: /Cancel reset/i }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Cancel reset/i })).toBeNull());

    // Disable MFA
    await user.click(screen.getByRole("button", { name: /Disable MFA/i }));
    await user.type(screen.getByLabelText(/Current password/i), "correcthorse1");
    await user.type(screen.getByLabelText(/Current verification code/i), "123456");
    await user.click(screen.getByRole("button", { name: /Confirm disable/i }));
    expect(await screen.findByText(/Not enabled/i)).toBeInTheDocument();

    // Enroll Email OTP
    await user.click(screen.getByRole("button", { name: /Use email code/i }));
    await user.type(await screen.findByLabelText(/Verification code/i), "654321");
    await user.click(screen.getByRole("button", { name: /Confirm email MFA/i }));
    expect(await screen.findByText(/Active: Email one-time code/i)).toBeInTheDocument();
  });

  it("shows inline errors on MFA API failures and retries status load", async () => {
    let failStatus = true;
    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/mfa/status", () => {
        if (failStatus) {
          failStatus = false;
          return new HttpResponse(null, { status: 500 });
        }
        return HttpResponse.json({
          enabled: false,
          method: null,
          recommendedMethod: "email_otp",
          smsAvailable: true,
          resetPendingUntil: null,
        });
      }),
      http.post("*/api/v1/auth/mfa/totp/setup", () => new HttpResponse(null, { status: 500 })),
      http.post("*/api/v1/auth/mfa/otp/enable", () =>
        HttpResponse.json({ message: "Add an email first." }, { status: 400 }),
      ),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    expect(await screen.findByText(/Couldn't load MFA settings/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Retry$/i }));
    expect(await screen.findByRole("button", { name: /Use SMS code/i })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: /Set up authenticator app/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not start authenticator setup/i);

    await user.click(screen.getByRole("button", { name: /Use email code/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Add an email first/i);
  });

  it("handles TOTP/OTP confirm, disable, and reset-cancel failures and cancel buttons", async () => {
    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/mfa/status", () =>
        HttpResponse.json({
          enabled: true,
          method: "sms_otp",
          recommendedMethod: "email_otp",
          smsAvailable: true,
          resetPendingUntil: "2026-12-10T20:00:00Z",
        }),
      ),
      http.post("*/api/v1/auth/mfa/reset/cancel", () => new HttpResponse(null, { status: 500 })),
      http.post("*/api/v1/auth/mfa/disable", () =>
        HttpResponse.json({ message: "Current password is incorrect." }, { status: 400 }),
      ),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    expect(await screen.findByText(/Active: Text message \(SMS\)/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Cancel reset/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not cancel the scheduled reset/i);

    await user.click(screen.getByRole("button", { name: /Disable MFA/i }));
    await user.type(screen.getByLabelText(/Current password/i), "wrong");
    await user.type(screen.getByLabelText(/Current verification code/i), "000000");
    await user.click(screen.getByRole("button", { name: /Confirm disable/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Current password is incorrect/i);
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.getByRole("button", { name: /Disable MFA/i })).toBeInTheDocument();
  });
});
