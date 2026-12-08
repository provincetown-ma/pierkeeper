import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SaveStatus } from "./SaveStatus";

describe("SaveStatus", () => {
  it("keeps a polite live region mounted when idle", () => {
    render(<SaveStatus status="idle" />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveAttribute("aria-atomic", "true");
    expect(status).toBeEmptyDOMElement();
  });

  it("renders pending, saving, and saved states", () => {
    const { rerender } = render(<SaveStatus status="pending" />);
    expect(screen.getByRole("status")).toHaveTextContent("Changes waiting to be saved");

    rerender(<SaveStatus status="saving" />);
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");

    rerender(<SaveStatus status="saved" />);
    expect(screen.getByRole("status")).toHaveTextContent("Saved ✓");
  });

  it("renders default and custom error messages and calls onRetry", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const { rerender } = render(<SaveStatus status="error" onRetry={onRetry} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Could not save changes.");

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<SaveStatus status="error" error="Radius must be a number." />);
    expect(screen.getByRole("status")).toHaveTextContent("Radius must be a number.");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});
