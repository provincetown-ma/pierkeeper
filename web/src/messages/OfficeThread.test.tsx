import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { Routes, Route } from "react-router";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { OfficeThreadPage } from "./OfficeThreadPage";
import AdminPersonThreadPage from "./AdminPersonThreadPage";

describe("resident office thread", () => {
  it("loads the thread, marks unread messages read, and sends a plain-text message", async () => {
    let markedRead = false;
    let postedBody = "";
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })),
      http.get("*/api/v1/me/office-thread", () =>
        HttpResponse.json({
          id: "th1",
          userId: "u1",
          personName: "Pat Boater",
          awaitingPerson: true,
          canSend: true,
          messages: [
            {
              id: "m1",
              authorRole: "staff",
              authorName: "The harbormaster",
              body: "Please send your slip number.",
              asksReply: true,
              createdAt: "2026-10-18T14:00:00Z",
              unread: true,
            },
          ],
        }),
      ),
      http.post("*/api/v1/me/office-thread/read", () => {
        markedRead = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/me/office-thread/messages", async ({ request }) => {
        const json = (await request.json()) as { body: string };
        postedBody = json.body;
        return HttpResponse.json(
          {
            id: "m2",
            authorRole: "person",
            authorUserId: "u1",
            authorName: "Pat Boater",
            body: json.body,
            asksReply: false,
            createdAt: "2026-10-18T14:05:00Z",
            unread: false,
          },
          { status: 201 },
        );
      }),
    );

    const { user } = renderWithProviders(
      <Routes>
        <Route path="/account/messages/office" element={<OfficeThreadPage />} />
      </Routes>,
      { route: "/account/messages/office" },
    );

    expect(await screen.findByText("Please send your slip number.")).toBeInTheDocument();
    expect(screen.getByText("The harbormaster asked you to reply.")).toBeInTheDocument();
    await waitFor(() => expect(markedRead).toBe(true));
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.type(screen.getByRole("textbox", { name: "Message" }), "Slip B-12");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(postedBody).toBe("Slip B-12"));
    expect(await screen.findByText("Slip B-12")).toBeInTheDocument();
  });

  it("shows cannotSendReason when blocked", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })),
      http.get("*/api/v1/me/office-thread", () =>
        HttpResponse.json({
          id: null,
          userId: "u1",
          personName: "Pat Boater",
          awaitingPerson: false,
          canSend: false,
          cannotSendReason: "this person's account is blocked in this town",
          messages: [],
        }),
      ),
    );

    renderWithProviders(<OfficeThreadPage />, { route: "/account/messages/office" });
    expect(await screen.findByText("this person's account is blocked in this town")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
  });

  it("shows load and send errors and empty state", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })),
      http.get("*/api/v1/me/office-thread", () => HttpResponse.json({ message: "boom" }, { status: 500 })),
    );
    renderWithProviders(<OfficeThreadPage />, { route: "/account/messages/office" });
    expect(await screen.findByText("Could not load your conversation with the office.")).toBeInTheDocument();

    server.use(
      http.get("*/api/v1/me/office-thread", () =>
        HttpResponse.json({ id: null, userId: null, personName: "Pat", awaitingPerson: false, canSend: true, messages: [] }),
      ),
      http.post("*/api/v1/me/office-thread/messages", () => HttpResponse.json({ message: "write a message", field: "body" }, { status: 400 })),
    );
    const { user } = renderWithProviders(<OfficeThreadPage />, { route: "/account/messages/office" });
    expect(await screen.findByText(/No messages yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("write a message");
  });
});

describe("admin person thread", () => {
  it("loads the resident thread, marks read, and sends a reply with asksReply", async () => {
    let markedRead = false;
    let sentPayload: { body: string; asksReply?: boolean } | null = null;
    server.use(
      http.get("*/api/v1/admin/users/u1/thread", () =>
        HttpResponse.json({
          id: "th1",
          userId: "u1",
          personName: "Pat Boater",
          personEmail: "pat@ptown.test",
          awaitingPerson: false,
          canSend: true,
          messages: [
            {
              id: "m1",
              authorRole: "person",
              authorUserId: "u1",
              authorName: "Pat Boater",
              body: "When does the office open?",
              asksReply: false,
              createdAt: "2026-10-18T12:00:00Z",
              unread: true,
            },
          ],
        }),
      ),
      http.post("*/api/v1/admin/users/u1/thread/read", () => {
        markedRead = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/users/u1/thread/messages", async ({ request }) => {
        sentPayload = (await request.json()) as { body: string; asksReply?: boolean };
        return HttpResponse.json(
          {
            id: "m2",
            authorRole: "staff",
            authorName: "Boss Admin",
            body: sentPayload.body,
            asksReply: !!sentPayload.asksReply,
            createdAt: "2026-10-18T12:10:00Z",
            unread: false,
          },
          { status: 201 },
        );
      }),
    );

    const { user } = renderWithProviders(
      <Routes>
        <Route path="/console/messages/people/:userId" element={<AdminPersonThreadPage />} />
      </Routes>,
      { route: "/console/messages/people/u1" },
    );

    expect(await screen.findByText("When does the office open?")).toBeInTheDocument();
    await waitFor(() => expect(markedRead).toBe(true));
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.type(screen.getByRole("textbox", { name: "Message" }), "At 8 AM.");
    await user.click(screen.getByRole("checkbox", { name: "Ask for a reply" }));
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(sentPayload).toEqual({ body: "At 8 AM.", asksReply: true }));
    expect(await screen.findByText("At 8 AM.")).toBeInTheDocument();
  });

  it("shows load and send errors", async () => {
    server.use(
      http.get("*/api/v1/admin/users/u1/thread", () => HttpResponse.json({ message: "not found" }, { status: 404 })),
    );
    renderWithProviders(
      <Routes>
        <Route path="/console/messages/people/:userId" element={<AdminPersonThreadPage />} />
      </Routes>,
      { route: "/console/messages/people/u1" },
    );
    expect(await screen.findByText("Conversation not found.")).toBeInTheDocument();

    server.use(
      http.get("*/api/v1/admin/users/u1/thread", () =>
        HttpResponse.json({ id: null, userId: "u1", personName: "Pat", awaitingPerson: false, canSend: true, messages: [] }),
      ),
      http.post("*/api/v1/admin/users/u1/thread/messages", () => HttpResponse.json({ message: "write a message", field: "body" }, { status: 400 })),
    );
    const { user } = renderWithProviders(
      <Routes>
        <Route path="/console/messages/people/:userId" element={<AdminPersonThreadPage />} />
      </Routes>,
      { route: "/console/messages/people/u1" },
    );
    expect(await screen.findByText("No messages yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("write a message");
  });
});
