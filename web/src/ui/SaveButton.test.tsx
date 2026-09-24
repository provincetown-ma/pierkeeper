import { describe, it, expect } from "vitest";
import { useState } from "react";
import { SaveButton } from "./SaveButton";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";

function Harness() {
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <form onSubmit={(e) => { e.preventDefault(); setBusy(true); setTimeout(() => { setBusy(false); setDirty(false); }, 10); }}>
      <button type="button" onClick={() => setDirty(true)}>edit</button>
      <SaveButton dirty={dirty} busy={busy} label="Save settings" />
    </form>
  );
}

describe("SaveButton", () => {
  it("tells the person whether their change is saved, without relying on a flash", async () => {
    const { user } = renderWithProviders(<Harness />, { route: "/" });

    // Nothing edited: there is nothing to save, and the button says so by being disabled.
    // (findBy: the providers resolve /auth/me before anything renders.)
    expect(await screen.findByRole("button", { name: "Save settings" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "edit" }));
    expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Save settings" }));

    // After saving, the form itself shows the outcome and cannot be submitted again.
    expect(await screen.findByRole("button", { name: /saved/i })).toBeDisabled();

    // The confirmation fades, but the disabled state remains as the lasting answer.
    await waitFor(
      () => expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled(),
      { timeout: 4000 },
    );
  });
});
