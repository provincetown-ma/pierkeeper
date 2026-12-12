import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { Routes, Route } from "react-router";
import { renderWithProviders, screen, within, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { Inbox } from "./Inbox";
import AdminMessages from "./AdminMessages";
import type { components } from "@harbor/core";
import { inboxQuery, pickerOptions } from "./useConversations";

type Conversation = components["schemas"]["Conversation"];

const vesselConv: Conversation = {
  kind: "vessel",
  id: "v1",
  title: "Sea Breeze",
  lastAt: "2026-10-18T14:00:00Z",
  lastSnippet: "Your bow line is chafed.",
  lastFromRole: "staff",
  lastFromName: "Boss Admin",
  unread: true,
  needsReply: true,
  link: "/account/vessels/v1",
  vesselId: "v1",
  vesselName: "Sea Breeze",
};
const appConv: Conversation = {
  kind: "application",
  id: "a1",
  title: "Mooring permit · 2026-0004",
  lastAt: "2026-10-17T10:00:00Z",
  lastSnippet: "Thanks, all set.",
  lastFromRole: "resident",
  lastFromName: "Jane Doe",
  unread: false,
  needsReply: false,
  link: "/permits/a1",
  applicationId: "a1",
  permitNumber: "M-104",
  vesselId: "v1",
  vesselName: "Sea Breeze",
};

describe("resident inbox", () => {
  it("lists every conversation, filters by kind, vessel, permit, unread and search, and pages", async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })),
      http.get("*/api/v1/me/inbox", ({ request }) => {
        const q = new URL(request.url).searchParams;
        queries.push(q);
        if (q.get("before") === "cursor-1") {
          return HttpResponse.json({ items: [{ ...appConv, id: "a2", title: "Kayak rack · 2026-0001", applicationId: "a2", permitNumber: null }] });
        }
        return HttpResponse.json({ items: [vesselConv, appConv], nextBefore: "cursor-1" });
      }),
    );
    const { user } = renderWithProviders(
      <Routes>
        <Route path="/account/messages" element={<Inbox />} />
        <Route path="/account/vessels/:id" element={<h1>Vessel page</h1>} />
      </Routes>,
      { route: "/account/messages" },
    );
    const officeLink = await screen.findByRole("link", { name: /Harbormaster Office/ });
    expect(officeLink).toHaveAttribute("href", "/account/messages/office");

    const list = await screen.findByRole("list", { name: "Conversations" });
    const rows = within(list).getAllByRole("link");
    expect(rows[0]).toHaveTextContent("Sea Breeze");
    expect(rows[0]).toHaveTextContent("Needs your reply");
    expect(rows[0]).toHaveTextContent("Boss Admin: Your bow line is chafed.");
    expect(within(rows[0]).getByLabelText("Unread")).toBeInTheDocument();
    expect(rows[0]).toHaveAttribute("href", "/account/vessels/v1");
    expect(within(rows[1]).queryByLabelText("Unread")).toBeNull();
    expect(rows[1]).not.toHaveTextContent("Needs your reply");

    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await within(list).findByText("Kayak rack · 2026-0001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Office" }));
    await waitFor(() => expect(queries.at(-1)?.get("kind")).toBe("office"));
    await user.click(screen.getByRole("button", { name: "Vessels" }));
    await waitFor(() => expect(queries.at(-1)?.get("kind")).toBe("vessel"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Vessel" }), "v1");
    await waitFor(() => expect(queries.at(-1)?.get("vessel")).toBe("v1"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Permit" }), "a1");
    await waitFor(() => expect(queries.at(-1)?.get("application")).toBe("a1"));
    await user.click(screen.getByRole("checkbox", { name: "Unread only" }));
    await waitFor(() => expect(queries.at(-1)?.get("unread")).toBe("true"));
    await user.type(screen.getByRole("searchbox", { name: "Search messages" }), "bow");
    await waitFor(() => expect(queries.at(-1)?.get("q")).toBe("bow"));
    // The search waits for the typing to stop: no request per letter.
    expect(queries.filter((q) => q.get("q") === "b")).toHaveLength(0);

    await user.click(await screen.findByText("Sea Breeze", { selector: "span" }));
    expect(await screen.findByRole("heading", { name: "Vessel page" })).toBeInTheDocument();
  });

  it("says when there is nothing", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })));
    renderWithProviders(<Inbox />, { route: "/account/messages" });
    expect(await screen.findByText("No messages yet.")).toBeInTheDocument();
  });
});

describe("admin inbox", () => {
  it("lists conversations with the resident, filters by person, and links to the admin record", async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get("*/api/v1/admin/users", () =>
        HttpResponse.json([{ id: "m1", email: "jane@x.test", displayName: "Jane Doe", role: "user", status: "active", emailVerified: true }]),
      ),
      http.get("*/api/v1/admin/inbox", ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json({
          items: [{ ...vesselConv, link: "/console/vessels/v1", needsReply: true, lastFromRole: "resident", lastFromName: "Jane Doe", counterpartUserId: "m1", counterpartName: "Jane Doe" }],
        });
      }),
    );
    const { user } = renderWithProviders(<AdminMessages />, { route: "/console/messages" });
    const list = await screen.findByRole("list", { name: "Conversations" });
    const row = within(list).getByRole("link");
    expect(row).toHaveAttribute("href", "/console/vessels/v1");
    expect(row).toHaveTextContent("Jane Doe · Sea Breeze");
    expect(within(row).getByRole("img", { name: "No photo of Jane Doe" })).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Search customers" }), "Jane");
    await user.click(await screen.findByRole("option", { name: /Jane Doe/ }));
    await waitFor(() => expect(queries.at(-1)?.get("person")).toBe("m1"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "office");
    await waitFor(() => expect(queries.at(-1)?.get("kind")).toBe("office"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "vessel");
    await waitFor(() => expect(queries.at(-1)?.get("kind")).toBe("vessel"));
    expect(queries.every((q) => !q.has("application"))).toBe(true);
  });
});

describe("inbox helpers", () => {
  it("sends only the filters that are set", () => {
    expect(inboxQuery({ unread: false, q: "  " })).toEqual({});
    expect(inboxQuery({ kind: "vessel", unread: true, q: " bow " }, "c1")).toEqual({ kind: "vessel", unread: true, q: "bow", before: "c1" });
  });

  it("keeps the vessel and permit choices seen so far", () => {
    const first = pickerOptions([vesselConv, appConv], { vessels: new Map(), permits: new Map() });
    const second = pickerOptions([], first);
    expect([...second.vessels]).toEqual([["v1", "Sea Breeze"]]);
    expect([...second.permits]).toEqual([["a1", "Mooring permit · 2026-0004 · M-104"]]);
  });
});
