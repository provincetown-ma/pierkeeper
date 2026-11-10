import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import AddEmailForm from "./AddEmailForm";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

const person = { id: "p1", email: "pat@x.test", role: "user", status: "active", displayName: "Pat Phone", emailVerified: false };

describe("AddEmailForm", () => {
  it("renders no nested form when embedded, and adds the email from its button", async () => {
    const onAdded = vi.fn();
    server.use(http.put("*/api/v1/admin/users/p1/contact", () => HttpResponse.json(person)));
    const { user } = renderWithProviders(
      <form><AddEmailForm userId="p1" embedded onAdded={onAdded} /></form>,
      { route: "/x", path: "/x" },
    );
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await user.type(await screen.findByLabelText("Email"), "pat@x.test");
    await user.click(screen.getByRole("button", { name: "Add email" }));
    await screen.findByText("Email added. A link to set a password was sent to pat@x.test.");
    expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ id: "p1", email: "pat@x.test" }));
  });

  it("shows a refusal on the email field", async () => {
    server.use(http.put("*/api/v1/admin/users/p1/contact", () =>
      HttpResponse.json({ message: "That email already belongs to an account. Ask the person to sign in with it. Accounts are not merged.", field: "email" }, { status: 409 })));
    const onAdded = vi.fn();
    const { user } = renderWithProviders(<AddEmailForm userId="p1" onAdded={onAdded} />, { route: "/x", path: "/x" });
    await user.type(await screen.findByLabelText("Email"), "taken@x.test");
    await user.click(screen.getByRole("button", { name: "Add email" }));
    expect(await screen.findByText(/That email already belongs to an account\./)).toBeInTheDocument();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("asks for an email before it calls the server", async () => {
    const { user } = renderWithProviders(<AddEmailForm userId="p1" onAdded={vi.fn()} />, { route: "/x", path: "/x" });
    await user.click(await screen.findByRole("button", { name: "Add email" }));
    expect(await screen.findByText("Enter an email address, for example name@example.com.")).toBeInTheDocument();
  });
});
