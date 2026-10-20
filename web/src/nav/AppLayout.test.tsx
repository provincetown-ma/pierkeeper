import { describe, it, expect, beforeEach } from "vitest";
import { useRef } from "react";
import { http, HttpResponse } from "msw";
import { Routes, Route } from "react-router-dom";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe, loggedOutMeHandler } from "../test/server";
import { AppLayout, useNavArea } from "./AppLayout";
import { isActive, navAreaForPath } from "./navLinks";

let mounts = 0;
// A stand-in page. `area="none"` hides the bar, the way the marketing page does.
function Page({ name, area }: { name: string; area?: "none" }) {
  const counted = useRef(false);
  if (!counted.current) {
    counted.current = true;
    mounts++;
  }
  useNavArea(area ?? null);
  return <h1>{name}</h1>;
}

function app(route: string) {
  return renderWithProviders(
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<Page name="Map page" />} />
        <Route path="/applications" element={<Page name="My permits page" />} />
        <Route path="/account/vessels" element={<Page name="Vessels page" />} />
        <Route path="/admin/permits" element={<Page name="Console page" />} />
        <Route path="/admin/users" element={<Page name="Users page" />} />
        <Route path="/permits/:key" element={<Page name="Record page" />} />
        <Route path="/welcome" element={<Page name="Marketing page" area="none" />} />
      </Route>
    </Routes>,
    { route },
  );
}

beforeEach(() => {
  mounts = 0;
  server.use(http.get("*/api/v1/admin/applications/open-count", () => HttpResponse.json({ count: 3 })));
});

describe("resident bar", () => {
  it("shows the public links and the sign-in doors to a visitor", async () => {
    server.use(loggedOutMeHandler);
    app("/");
    const bar = await screen.findByRole("navigation", { name: "Main" });
    expect(await within(bar).findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(within(bar).getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/register");
    expect(within(bar).getByRole("link", { name: "Map" })).toHaveAttribute("aria-current", "page");
    expect(within(bar).getByRole("link", { name: "Available" })).toHaveAttribute("href", "/available");
    expect(within(bar).getByRole("link", { name: "Apply" })).toHaveAttribute("href", "/apply");
    expect(within(bar).queryByRole("link", { name: "My permits" })).not.toBeInTheDocument();
    expect(within(bar).queryByRole("link", { name: /Manage harbor/ })).not.toBeInTheDocument();
  });

  it("gives a boater their own links and account menu, and no admin door", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user", displayName: "Pat Boater" })));
    const { user } = app("/applications");
    const bar = await screen.findByRole("navigation", { name: "Main" });
    expect(await within(bar).findByRole("link", { name: "My permits" })).toHaveAttribute("aria-current", "page");

    await user.click(within(bar).getByRole("button", { name: /Pat Boater/ }));
    expect(within(bar).getByRole("link", { name: "My vessels" })).toHaveAttribute("href", "/account/vessels");
    expect(within(bar).getByRole("link", { name: "My insurance" })).toHaveAttribute("href", "/account/insurance");
    expect(within(bar).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(within(bar).queryByRole("link", { name: /Manage harbor/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("shows a boater what they owe, linked to Payments", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user", displayName: "Pat Boater" })),
      http.get("*/api/v1/me/account", () =>
        HttpResponse.json({ dueCents: 4200, openInvoiceCount: 2, unbilledCents: 500, unbilledCount: 1, lines: [] }),
      ),
    );
    const { user } = app("/");
    const bar = await screen.findByRole("navigation", { name: "Main" });
    const owed = await within(bar).findByRole("link", { name: "Balance due $42.00. See your payments." });
    expect(owed).toHaveTextContent("$42.00 due");
    expect(owed).toHaveAttribute("href", "/account/payments");
    await user.click(within(bar).getByRole("button", { name: /Pat Boater/ }));
    expect(within(bar).getByRole("link", { name: "Payments" })).toHaveAttribute("href", "/account/payments");
  });

  it("shows no balance button when nothing is owed", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user", displayName: "Pat Boater" })));
    app("/");
    const bar = await screen.findByRole("navigation", { name: "Main" });
    await within(bar).findByRole("button", { name: /Pat Boater/ });
    expect(within(bar).queryByRole("link", { name: /See your payments/ })).toBeNull();
  });

  it("shows the unread conversations beside Messages in the account menu", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user", displayName: "Pat Boater" })),
      http.get("*/api/v1/me/inbox/count", () => HttpResponse.json({ unread: 2 })),
    );
    const { user } = app("/");
    const bar = await screen.findByRole("navigation", { name: "Main" });
    await user.click(await within(bar).findByRole("button", { name: /Pat Boater/ }));
    const messages = within(bar).getByRole("link", { name: /^Messages/ });
    expect(messages).toHaveAttribute("href", "/account/messages");
    await waitFor(() => expect(within(messages).getByLabelText("2 unread conversations")).toBeInTheDocument());
  });

  it("gives an admin a Manage harbor door with the open count", async () => {
    app("/");
    const bar = await screen.findByRole("navigation", { name: "Main" });
    const door = await within(bar).findByRole("link", { name: /Manage harbor/ });
    expect(door).toHaveAttribute("href", "/admin/permits?tab=queue");
    await waitFor(() => expect(within(door).getByText("3")).toBeInTheDocument());
  });
});

describe("admin area", () => {
  it("replaces the resident bar with the admin bar and the admin menu", async () => {
    app("/admin/users");
    const bar = await screen.findByRole("navigation", { name: "Admin" });
    expect(within(bar).getByText("Admin")).toBeInTheDocument();
    expect(within(bar).getByRole("link", { name: "← Exit admin" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();

    const menu = screen.getByRole("complementary", { name: "Admin pages" });
    expect(within(menu).getByText("Work")).toBeInTheDocument();
    expect(within(menu).getByText("Setup")).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Users" })).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByRole("link", { name: "Permit types" })).toHaveAttribute("href", "/admin/permit-types");
    expect(within(menu).getByRole("link", { name: "Harbor settings" })).toHaveAttribute("href", "/admin/harbor");
    // Issuing a permit in person is a top-level action: first in the menu, and in the bar.
    expect(within(menu).getByRole("link", { name: "Issue a permit" })).toHaveAttribute("href", "/admin/issue");
    expect(within(bar).getByRole("link", { name: "+ Issue a permit" })).toHaveAttribute("href", "/admin/issue");
    const console = within(menu).getByRole("link", { name: /Permits & applications/ });
    await waitFor(() => expect(within(console).getByText("3")).toBeInTheDocument());
    // A tenant admin who is not a platform admin has no Platform group.
    expect(within(menu).queryByText("Platform")).not.toBeInTheDocument();
  });

  it("shows Messages to every admin, without a permission, with the unread conversations", async () => {
    server.use(http.get("*/api/v1/admin/inbox/count", () => HttpResponse.json({ unread: 4 })));
    app("/admin/users");
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    const messages = await within(menu).findByRole("link", { name: /^Messages/ });
    expect(messages).toHaveAttribute("href", "/admin/messages");
    await waitFor(() => expect(within(messages).getByLabelText("4 unread conversations")).toBeInTheDocument());
  });

  it("shows a capped unread count as 999+", async () => {
    server.use(http.get("*/api/v1/admin/inbox/count", () => HttpResponse.json({ unread: 1000, capped: true })));
    app("/admin/users");
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    const messages = await within(menu).findByRole("link", { name: /^Messages/ });
    await waitFor(() => expect(within(messages).getByLabelText("More than 999 unread conversations")).toHaveTextContent("999+"));
  });

  it("offers Sell only to an admin with the sales.record permission", async () => {
    app("/admin/users");
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(within(menu).getByRole("link", { name: "Products" })).toHaveAttribute("href", "/admin/products");
    expect(within(menu).queryByRole("link", { name: "Sell" })).toBeNull();
    expect(screen.queryByRole("link", { name: "+ Sell" })).toBeNull();
  });

  it("puts Sell beside Issue a permit, in the menu and the bar, with the permission", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] })));
    app("/admin/users");
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    const bar = screen.getByRole("navigation", { name: "Admin" });
    expect(await within(menu).findByRole("link", { name: "Sell" })).toHaveAttribute("href", "/admin/sell");
    expect(within(bar).getByRole("link", { name: "+ Sell" })).toHaveAttribute("href", "/admin/sell");
    const work = within(menu).getAllByRole("link").map((l) => l.textContent);
    expect(work.indexOf("Sell")).toBe(work.indexOf("Issue a permit") + 1);
  });

  it("lists Live activity in the Work group, right after Sell", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] })));
    app("/admin/users");
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(menu).findByRole("link", { name: "Live activity" })).toHaveAttribute("href", "/admin/activity");
    const work = within(menu).getAllByRole("link").map((l) => l.textContent);
    expect(work.indexOf("Live activity")).toBe(work.indexOf("Sell") + 1);
  });

  it("Exit admin returns to the resident area", async () => {
    const { user } = app("/admin/users");
    await user.click(await screen.findByRole("link", { name: "← Exit admin" }));
    expect(await screen.findByRole("heading", { name: "Map page" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("the URL alone decides the area: a shared record URL stays in the resident area for an admin", async () => {
    app("/permits/P-1");
    expect(await screen.findByRole("heading", { name: "Record page" })).toBeInTheDocument();
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("a page with its own header gets no bar", async () => {
    app("/welcome");
    expect(await screen.findByRole("heading", { name: "Marketing page" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument());
    expect(screen.queryByRole("navigation", { name: "Admin" })).not.toBeInTheDocument();
    // Hiding the bar did not mount the page a second time.
    expect(mounts).toBe(1);
  });
});

describe("navLinks", () => {
  it("puts /admin paths in the admin area and everything else in the resident area", () => {
    expect(navAreaForPath("/admin/users")).toBe("admin");
    expect(navAreaForPath("/admin")).toBe("admin");
    expect(navAreaForPath("/administrator")).toBe("resident");
    expect(navAreaForPath("/permits/P-1")).toBe("resident");
  });

  it("matches whole path segments and ignores the query", () => {
    const permits = { to: "/admin/permits?tab=queue", label: "P", activeFor: ["/admin/applications/"] };
    expect(isActive(permits, "/admin/permits")).toBe(true);
    expect(isActive(permits, "/admin/permit-types")).toBe(false);
    expect(isActive(permits, "/admin/applications/abc")).toBe(true);
    expect(isActive({ to: "/", label: "Map" }, "/apply")).toBe(false);
  });
});
