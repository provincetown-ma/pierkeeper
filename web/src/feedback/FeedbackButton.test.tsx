import { describe, it, expect } from "vitest";
import { useRef, useState } from "react";
import { useCornerObstacle } from "../lib/cornerInset";
import { http, HttpResponse } from "msw";
import { Routes, Route } from "react-router";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";
import { currentBasePath } from "../tenant/context";
import { AppLayout } from "../nav/AppLayout";

const API = `${window.location.origin}${currentBasePath()}/api/v1`;

// A stand-in for the depth legend: a box whose top is 160 px above the bottom of the window.
function Legend() {
  const ref = useRef<HTMLDivElement>(null);
  useCornerObstacle(ref);
  return <div ref={ref} data-testid="legend" />;
}

function LegendPage() {
  const [shown, setShown] = useState(true);
  return <>
    <h1>Legend page</h1>
    <button type="button" onClick={() => setShown(false)}>Hide the legend</button>
    {shown && <Legend />}
  </>;
}

function app(route = "/") {
  return renderWithProviders(
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<h1>Map page</h1>} />
        <Route path="/legend" element={<LegendPage />} />
      </Route>
    </Routes>,
    { route },
  );
}

// The feedback button (#25): a signed-in person sends a problem or an idea from any page.
describe("FeedbackButton", () => {
  it("does not show to a person who is not signed in", async () => {
    server.use(loggedOutMeHandler);
    app();
    await screen.findByRole("heading", { name: "Map page" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Feedback" })).toBeNull());
  });

  it("sends an idea with the page and the window, then thanks the person", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(http.post(`${API}/feedback`, async ({ request }) => {
      body = (await request.json()) as Record<string, unknown>;
      return new HttpResponse(null, { status: 204 });
    }));
    const { user } = app();
    await user.click(await screen.findByRole("button", { name: "Feedback" }));
    const dialog = screen.getByRole("dialog", { name: "Send feedback" });
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    // An empty message stays in the form with the error under the field.
    await user.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(within(dialog).getByText("Write your message.")).toBeTruthy();
    expect(body).toBeNull();

    await user.click(within(dialog).getByRole("radio", { name: "An idea" }));
    await user.type(within(dialog).getByLabelText("Your message"), "Show the tide.");
    await user.click(within(dialog).getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Thank you. We got your message.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(body).toMatchObject({ kind: "idea", message: "Show the tide.", pageUrl: window.location.href });
    expect(typeof body!.screenWidth).toBe("number");
    expect(typeof body!.browser).toBe("string");
    expect(screen.getByRole("button", { name: "Feedback" })).toBeTruthy();
  });

  it("keeps the message when the server refuses the eleventh in one hour", async () => {
    server.use(http.post(`${API}/feedback`, () =>
      HttpResponse.json({ message: "You sent 10 messages in the last hour. Send this message later." }, { status: 429 })));
    const { user } = app();
    await user.click(await screen.findByRole("button", { name: "Feedback" }));
    const dialog = screen.getByRole("dialog", { name: "Send feedback" });
    await user.type(within(dialog).getByLabelText("Your message"), "The map is blank.");
    await user.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("You sent 10 messages in the last hour. Send this message later.")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Send feedback" })).toBeTruthy();
    expect((within(dialog).getByLabelText("Your message") as HTMLTextAreaElement).value).toBe("The map is blank.");
  });

  it("shows the server's field error under the message", async () => {
    server.use(http.post(`${API}/feedback`, () =>
      HttpResponse.json({ message: "Write at most 5000 characters.", field: "message" }, { status: 400 })));
    const { user } = app();
    await user.click(await screen.findByRole("button", { name: "Feedback" }));
    const dialog = screen.getByRole("dialog", { name: "Send feedback" });
    await user.type(within(dialog).getByLabelText("Your message"), "x");
    await user.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(await within(dialog).findByText("Write at most 5000 characters.")).toBeTruthy();
  });

  it("moves above a map legend in the corner, and back when the legend goes", async () => {
    const rect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.getAttribute("data-testid") === "legend") {
        return { top: window.innerHeight - 160, bottom: window.innerHeight - 24, left: 0, right: 0, width: 0, height: 136, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return rect.call(this);
    };
    try {
      const { user } = app("/legend");
      const button = await screen.findByRole("button", { name: "Feedback" });
      await waitFor(() => expect(button.style.getPropertyValue("--corner-inset")).toBe("160px"));
      expect(button.className).toContain("md:bottom-[max(3rem,calc(var(--corner-inset,0px)+0.75rem))]");
      await user.click(screen.getByRole("button", { name: "Hide the legend" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Feedback" }).style.getPropertyValue("--corner-inset")).toBe(""));
    } finally {
      HTMLElement.prototype.getBoundingClientRect = rect;
    }
  });
});
