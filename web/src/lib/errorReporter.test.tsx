import { http, HttpResponse } from "msw";
import { render, screen, waitFor } from "@testing-library/react";
import { server } from "../test/server";
import { api } from "../auth/csrf";
import { currentBasePath } from "../tenant/context";
import {
  installErrorReporter,
  lastFailedRequestId,
  reportError,
  resetErrorReporter,
} from "./errorReporter";
import { ErrorBoundary } from "../ui/ErrorBoundary";

const API = `${window.location.origin}/api/v1`;

type Report = Record<string, string | undefined>;

function captureReports(): Report[] {
  const reports: Report[] = [];
  server.use(
    http.post(`${API}/client-errors`, async ({ request }) => {
      reports.push((await request.json()) as Report);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return reports;
}

let uninstall: () => void = () => {};
afterEach(() => {
  uninstall();
  resetErrorReporter();
});

describe("errorReporter", () => {
  it("is off in tests unless a test turns it on", async () => {
    const reports = captureReports();
    uninstall = installErrorReporter();
    expect(reportError(new Error("ignored"))).toBe(false);
    // No error object: with no listener, Vitest would treat one as an uncaught exception.
    window.dispatchEvent(new ErrorEvent("error", { message: "ignored too" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(reports).toHaveLength(0);
  });

  it("posts an unhandled error with the page, the stack, the release and the last failed request id", async () => {
    const reports = captureReports();
    server.use(
      // The shared client calls the town's API; the reporter posts to the root (API).
      http.get(`${window.location.origin}${currentBasePath()}/api/v1/tenant`, () =>
        HttpResponse.json({ message: "boom" }, { status: 500, headers: { "X-Request-Id": "host/abc-000042" } }),
      ),
    );
    await api.GET("/tenant");
    expect(lastFailedRequestId()).toBe("host/abc-000042");

    uninstall = installErrorReporter({ enabled: true });
    window.history.pushState({}, "", "/admin/permits");
    const err = new Error("x is undefined");
    window.dispatchEvent(new ErrorEvent("error", { error: err, message: "Uncaught TypeError: x is undefined" }));

    await waitFor(() => expect(reports).toHaveLength(1));
    const r = reports[0];
    expect(r.message).toBe("x is undefined");
    expect(r.page).toBe("/admin/permits");
    expect(r.requestId).toBe("host/abc-000042");
    expect(r.release).toBe("dev");
    expect(r.stack).toContain("x is undefined");
    expect(r.userAgent).toBeTruthy();
  });

  it("reports an unhandled promise rejection and cuts a long message to 500 characters", async () => {
    const reports = captureReports();
    uninstall = installErrorReporter({ enabled: true });
    const ev = new Event("unhandledrejection") as Event & { reason: unknown };
    ev.reason = "x".repeat(800);
    window.dispatchEvent(ev);
    await waitFor(() => expect(reports).toHaveLength(1));
    expect(reports[0].message).toHaveLength(500);
    expect(reports[0].stack).toBeUndefined();
  });

  it("sends the same message once in 10 seconds, and at most 10 reports per page load", async () => {
    const reports = captureReports();
    let t = 1_000_000;
    uninstall = installErrorReporter({ enabled: true, now: () => t });

    expect(reportError(new Error("same"))).toBe(true);
    expect(reportError(new Error("same"))).toBe(false);
    t += 9_999;
    expect(reportError(new Error("same"))).toBe(false);
    t += 1;
    expect(reportError(new Error("same"))).toBe(true);

    for (let i = 0; i < 20; i++) reportError(new Error(`different ${i}`));
    await waitFor(() => expect(reports).toHaveLength(10));
    await new Promise((r) => setTimeout(r, 20));
    expect(reports).toHaveLength(10);
  });

  it("never throws when the report cannot be sent", async () => {
    server.use(http.post(`${API}/client-errors`, () => HttpResponse.error()));
    uninstall = installErrorReporter({ enabled: true });
    expect(() => reportError(new Error("network down"))).not.toThrow();
    await new Promise((r) => setTimeout(r, 20));
  });

  it("the root error boundary reports a render error and offers a reload", async () => {
    const reports = captureReports();
    uninstall = installErrorReporter({ enabled: true });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    function Broken(): never {
      throw new Error("render failed");
    }
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(await screen.findByText("Something went wrong. Reload the page.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
    await waitFor(() => expect(reports.some((r) => r.message === "render failed")).toBe(true));
    const r = reports.find((x) => x.message === "render failed")!;
    expect(r.stack).toContain("Broken");
    quiet.mockRestore();
  });
});
