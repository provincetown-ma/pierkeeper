import { http, HttpResponse } from "msw";
import { waitFor } from "@testing-library/react";
import * as Sentry from "@sentry/react";
import { server } from "../test/server";
import { installErrorReporter, resetErrorReporter } from "./errorReporter";
import { installSentry, reactRootErrorHooks, sentryOptions } from "./sentry";

// Only init is replaced: the test must not start a real client.
vi.mock("@sentry/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/react")>()),
  init: vi.fn(),
}));

const DSN = "https://public@o1.ingest.us.sentry.io/2";

afterEach(() => {
  resetErrorReporter();
  vi.restoreAllMocks();
  vi.mocked(Sentry.init).mockClear();
});

describe("sentryOptions", () => {
  it("is off without a DSN", () => {
    expect(sentryOptions({})).toBeNull();
    expect(sentryOptions({ dsn: "" })).toBeNull();
  });

  it("samples every trace outside production and no PII", () => {
    const o = sentryOptions({ dsn: DSN, environment: "staging", release: "abc123" })!;
    expect(o.dsn).toBe(DSN);
    expect(o.environment).toBe("staging");
    expect(o.release).toBe("abc123");
    expect(o.tracesSampleRate).toBe(1.0);
    expect(o.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    });
    expect(o.replaysSessionSampleRate).toBe(0);
    expect(o.replaysOnErrorSampleRate).toBe(1.0);
  });

  it("samples 10 percent of the traces in production", () => {
    expect(sentryOptions({ dsn: DSN, environment: "production" })!.tracesSampleRate).toBe(0.1);
  });

  it("names a build without an environment development", () => {
    const o = sentryOptions({ dsn: DSN })!;
    expect(o.environment).toBe("development");
    expect(o.release).toBeUndefined();
  });

  it("sends the trace only to this origin's paths", () => {
    const targets = sentryOptions({ dsn: DSN })!.tracePropagationTargets as RegExp[];
    const first = targets[0] as RegExp;
    expect(first.test("/api/v1/me")).toBe(true);
    expect(first.test("//evil.example/api")).toBe(false);
  });
});

describe("installSentry", () => {
  it("does not start Sentry without a DSN", () => {
    expect(installSentry({})).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it("starts Sentry with a DSN", () => {
    expect(installSentry({ dsn: DSN, environment: "staging" })).toBe(true);
    expect(Sentry.init).toHaveBeenCalledWith(expect.objectContaining({ dsn: DSN, environment: "staging" }));
  });
});

describe("reactRootErrorHooks", () => {
  it("sends an uncaught error to the browser error reporter too", async () => {
    const reports: unknown[] = [];
    server.use(
      http.post(`${window.location.origin}/api/v1/client-errors`, async ({ request }) => {
        reports.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    installErrorReporter({ enabled: true });
    vi.spyOn(console, "error").mockImplementation(() => {});

    reactRootErrorHooks.onUncaughtError(new Error("render failed"), { componentStack: "\n    at Page" });

    await waitFor(() => expect(reports).toHaveLength(1));
    expect(reports[0]).toMatchObject({ message: "render failed" });
    expect(console.error).toHaveBeenCalled();
  });

  it("writes caught and recoverable errors to the console", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    reactRootErrorHooks.onCaughtError(new Error("caught"), { componentStack: "" });
    reactRootErrorHooks.onRecoverableError(new Error("recovered"), { componentStack: "" });
    expect(log).toHaveBeenCalledTimes(2);
  });
});
