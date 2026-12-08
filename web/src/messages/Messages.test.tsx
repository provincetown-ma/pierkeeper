import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { Routes, Route } from "react-router";
import { renderWithProviders, screen, within, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { AppLayout } from "../nav/AppLayout";
import ComposeMessage from "./ComposeMessage";
import MessageDetail from "./MessageDetail";
import AdminMessages from "./AdminMessages";
import { Inbox, InboxMessagePage } from "./Inbox";
import { MemberPermissionsSection } from "../people/MemberPermissions";

const sender = { ...defaultMe, permissions: ["messages.send"] };

const channels = [
  { key: "email", label: "Email", available: true, description: "Sent to the person's email address." },
  { key: "in_app", label: "In the app", available: true, description: "Shown under the bell." },
  { key: "sms", label: "Text message", available: false, description: "Sent to the phone number." },
];
const types = [
  { id: "t-moor", name: "Mooring", active: true },
  { id: "t-kayak", name: "Kayak rack", active: true },
];
const users = [
  { id: "u-ann", email: "ann@x.test", displayName: "Ann Lee", role: "user", status: "active", emailVerified: true },
  { id: "u-bo", email: "bo@x.test", displayName: "", role: "user", status: "active", emailVerified: true },
];

function composeHandlers(sent: unknown[], previews: unknown[]) {
  server.use(
    http.get("*/api/v1/auth/me", () => HttpResponse.json(sender)),
    http.get("*/api/v1/admin/messages/channels", () => HttpResponse.json(channels)),
    http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(types)),
    http.get("*/api/v1/admin/users", () => HttpResponse.json(users)),
    http.post("*/api/v1/admin/messages/preview", async ({ request }) => {
      const body = (await request.json()) as { audience: { permitTypeIds?: string[]; userIds?: string[] } };
      previews.push(body.audience);
      const count = body.audience.permitTypeIds ? 3 : (body.audience.userIds?.length ?? 0);
      return HttpResponse.json({
        count, withPhone: 1, summary: body.audience.permitTypeIds ? "Holders of an active Mooring permit" : "1 person picked by hand",
        sample: [{ userId: "u-ann", email: "ann@x.test", name: "Ann Lee", hasPhone: true }],
      });
    }),
    http.post("*/api/v1/admin/messages", async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({
        id: "b1", senderEmail: sender.email, subject: "Storm", body: "x", channels: ["email", "in_app"],
        audienceSummary: "", recipientCount: 3, createdAt: "2026-09-30T12:00:00Z", pending: 3, sent: 3, failed: 0, skipped: 0,
      }, { status: 202 });
    }),
  );
}

function composeApp(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/console/messages/new" element={<ComposeMessage />} />
      <Route path="/console/messages/:id" element={<h1>Message page</h1>} />
    </Routes>,
    { route },
  );
}

describe("messages to customers", () => {
  it("builds an audience, shows the count, asks once more, and sends", async () => {
    const sent: unknown[] = [];
    const previews: unknown[] = [];
    composeHandlers(sent, previews);
    const { user } = composeApp("/console/messages/new");

    await user.click(await screen.findByRole("radio", { name: "Choose a group or people" }));
    await user.click(await screen.findByRole("checkbox", { name: "Mooring" }));
    expect(await screen.findByText("3 people")).toBeInTheDocument();
    expect(screen.getByText("Holders of an active Mooring permit")).toBeInTheDocument();

    // Texts are offered but not set up.
    expect(screen.getByRole("checkbox", { name: /Text message/ })).toBeDisabled();
    expect(screen.getByText("Not set up yet")).toBeInTheDocument();

    const send = screen.getByRole("button", { name: "Send to 3 people" });
    expect(send).toBeDisabled();
    expect(screen.getByText("Write a subject.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Subject"), "Storm");
    await user.type(screen.getByLabelText("Message"), "Secure your boat.");
    await user.click(screen.getByRole("button", { name: "Send to 3 people" }));

    const confirm = screen.getByRole("alert");
    expect(confirm).toHaveTextContent("by email and in the app to 3 people");
    await user.click(within(confirm).getByRole("button", { name: "Yes, send it now" }));
    expect(await screen.findByRole("heading", { name: "Message page" })).toBeInTheDocument();
    expect(sent[0]).toEqual({ subject: "Storm", body: "Secure your boat.", channels: ["email", "in_app"], audience: { permitTypeIds: ["t-moor"] } });
  });

  it("starts with one person when opened from their page", async () => {
    const sent: unknown[] = [];
    const previews: unknown[] = [];
    composeHandlers(sent, previews);
    composeApp("/console/messages/new?to=u-ann");
    // The list appears before the person's name is read; wait for the name.
    const picked = await screen.findByRole("list", { name: "People picked by name" });
    await waitFor(() => expect(picked).toHaveTextContent("Ann Lee"));
    expect(await screen.findByText("1 person")).toBeInTheDocument();
    expect(previews[0]).toEqual({ userIds: ["u-ann"] });
  });

  it("lists sent messages and shows each person's delivery", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(sender)),
      http.get("*/api/v1/admin/messages", () => HttpResponse.json([{
        id: "b1", senderEmail: "hm@x.test", subject: "Storm warning", body: "x", channels: ["email", "in_app"],
        audienceSummary: "People · with a boat", recipientCount: 2, createdAt: "2026-09-30T12:00:00Z", pending: 0, sent: 3, failed: 0, skipped: 1,
      }])),
      http.get("*/api/v1/admin/messages/b1", () => HttpResponse.json({
        id: "b1", senderEmail: "hm@x.test", subject: "Storm warning", body: "First paragraph.\n\nSecond paragraph.",
        channels: ["email", "in_app"], audienceSummary: "People · with a boat", recipientCount: 2,
        createdAt: "2026-09-30T12:00:00Z", pending: 0, sent: 3, failed: 0, skipped: 1, audience: { hasVessel: true },
        recipients: [
          { userId: "u-ann", email: "ann@x.test", name: "Ann Lee", readAt: "2026-09-30T13:00:00Z",
            deliveries: [{ channel: "email", status: "sent", detail: "", openedAt: "2026-09-30T12:30:00Z" }, { channel: "in_app", status: "sent", detail: "" }] },
          { userId: "u-bo", email: "bo@x.test", name: "", readAt: null,
            deliveries: [{ channel: "email", status: "skipped", detail: "No email address" }, { channel: "in_app", status: "sent", detail: "" }] },
        ],
      })),
    );
    const { user } = renderWithProviders(
      <Routes>
        <Route path="/console/messages" element={<AdminMessages />} />
        <Route path="/console/messages/:id" element={<MessageDetail />} />
      </Routes>,
      { route: "/console/messages?tab=groups" },
    );
    expect(await screen.findByRole("tab", { name: "Sent to groups" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("2 people · People · with a boat")).toBeInTheDocument();
    expect(screen.getByText(/3 sent · 1 not sent/)).toBeInTheDocument();
    await user.click(screen.getByText("Storm warning"));

    const table = await screen.findByRole("table", { name: "Recipients (2)" });
    const ann = within(table).getByRole("link", { name: "Ann Lee" }).closest("tr")!;
    expect(ann).toHaveTextContent(/Opened .*Read /);
    const bo = within(table).getByRole("link", { name: "bo@x.test" }).closest("tr")!;
    expect(bo).toHaveTextContent("Not sent: No email address");
    expect(bo).toHaveTextContent("Not read yet");
    expect(screen.getByText("Second paragraph.")).toBeInTheDocument();
  });

  it("the person reads an announcement from the inbox, which marks it read", async () => {
    const read: string[] = [];
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })),
      http.get("*/api/v1/me/inbox", () => HttpResponse.json({ items: [
        { kind: "announcement", id: "b1", title: "Storm warning", lastAt: "2026-09-30T12:00:00Z", lastSnippet: "Secure your boat.",
          lastFromRole: "staff", lastFromName: "The harbormaster", unread: true, needsReply: false, link: "/account/messages/b1" },
      ] })),
      http.get("*/api/v1/me/messages", () => HttpResponse.json([
        { id: "b1", subject: "Storm warning", body: "Secure your boat.", createdAt: "2026-09-30T12:00:00Z", readAt: null },
      ])),
      http.post("*/api/v1/me/messages/:id/read", ({ params }) => {
        read.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderWithProviders(
      <Routes>
        <Route path="/account/messages" element={<Inbox />} />
        <Route path="/account/messages/:id" element={<InboxMessagePage />} />
      </Routes>,
      { route: "/account/messages" },
    );
    expect(await screen.findByLabelText("Unread")).toBeInTheDocument();
    await user.click(screen.getByText("Storm warning"));
    expect(await screen.findByRole("heading", { name: "Storm warning" })).toBeInTheDocument();
    expect(screen.getByText("Secure your boat.")).toBeInTheDocument();
    await waitFor(() => expect(read).toEqual(["b1"]));
  });

  it("shows Messages in the admin menu to every admin; Sent to groups only with the permission", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json(users)));
    const page = (
      <Routes>
        <Route path="/console/messages" element={<AdminMessages />} />
      </Routes>
    );
    const first = renderWithProviders(page, { route: "/console/messages?tab=groups" });
    // Without messages.send the groups tab is not there, and the page stays on Conversations.
    expect(await screen.findByRole("tab", { name: "Conversations" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Sent to groups" })).toBeNull();
    expect(await screen.findByText("No conversations yet.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New message" })).toBeNull();
    first.unmount();

    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(sender)),
      http.get("*/api/v1/admin/messages", () => HttpResponse.json([])),
    );
    const { user } = renderWithProviders(page, { route: "/console/messages" });
    await user.click(await screen.findByRole("tab", { name: "Sent to groups" }));
    expect(await screen.findByRole("link", { name: "New message" })).toHaveAttribute("href", "/console/messages/new");
    expect(await screen.findByText("No messages sent yet.")).toBeInTheDocument();
  });

  it("an admin gives a permission they hold; one they lack is read-only", async () => {
    const puts: unknown[] = [];
    const perms = (granted: boolean, canChange: boolean) => ({
      role: "admin",
      permissions: [{ key: "messages.send", label: "Send messages to customers", description: "Email or notify customers.", granted, canChange }],
    });
    server.use(
      http.get("*/api/v1/admin/users/u-dep/permissions", () => HttpResponse.json(perms(false, true))),
      http.put("*/api/v1/admin/users/u-dep/permissions", async ({ request }) => {
        puts.push(await request.json());
        return HttpResponse.json(perms(true, true));
      }),
      http.get("*/api/v1/admin/users/u-other/permissions", () => HttpResponse.json(perms(false, false))),
    );
    const first = renderWithProviders(<MemberPermissionsSection userId="u-dep" />);
    const box = await screen.findByRole("checkbox", { name: /Send messages to customers/ });
    await first.user.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(puts).toEqual([{ permissions: ["messages.send"] }]);
    first.unmount();

    renderWithProviders(<MemberPermissionsSection userId="u-other" />);
    expect(await screen.findByRole("checkbox", { name: /Send messages to customers/ })).toBeDisabled();
    expect(screen.getByText("Only an admin who holds this permission can change it.")).toBeInTheDocument();
  });
});
