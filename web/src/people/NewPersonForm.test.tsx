import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import NewPersonForm from "./NewPersonForm";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

// The form is reused inside another form (issue a permit, Task 8). Then it must not nest a
// <form>, and its button must submit on click.
describe("NewPersonForm embedded", () => {
  it("renders no nested form and saves from its button", async () => {
    const onCreated = vi.fn();
    server.use(http.post("*/api/v1/admin/people", () =>
      HttpResponse.json({ person: { id: "p9", email: "", phone: "+15085550142", role: "user", status: "active", displayName: "Embedded", emailVerified: false }, existingAccount: false })));
    const { user } = renderWithProviders(
      <form><NewPersonForm embedded onCreated={onCreated} /></form>,
      { route: "/console/permits/issue", path: "/console/permits/issue" },
    );
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await user.type(await screen.findByLabelText("Name"), "Embedded");
    await user.type(screen.getByLabelText("Phone"), "508-555-0142");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    await screen.findByText("Added Embedded.");
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "p9" }), false);
  });

  it("says the person is already a customer here and links to their page", async () => {
    server.use(http.post("*/api/v1/admin/people", () =>
      HttpResponse.json({
        message: "Pat Boater is already a customer here. Open their page to change the account.",
        field: "email",
        existingPersonId: "p7",
      }, { status: 409 })));
    const { user } = renderWithProviders(<NewPersonForm onCreated={vi.fn()} />, { route: "/console/users", path: "/console/users" });
    await user.type(await screen.findByLabelText("Name"), "Pat Boater");
    await user.type(screen.getByLabelText("Email"), "pat@x.test");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    await screen.findByText(/Pat Boater is already a customer here/);
    const link = screen.getByRole("link", { name: "Open the page of this person" });
    expect(link.getAttribute("href")).toContain("/console/users/p7");
    expect(screen.queryByRole("button", { name: "Add anyway" })).toBeNull();
  });
});
