import { http, HttpResponse } from "msw";
import { waitFor } from "@testing-library/react";
import * as Sentry from "@sentry/react";
import { server } from "../test/server";
import { installErrorReporter, resetErrorReporter } from "./errorReporter";
import {
  installSentry,
  reactRootErrorHooks,
  scrubRecordingEvent,
  scrubReplayEvent,
  scrubUrlSecrets,
  sentryEnvironment,
  sentryOptions,
} from "./sentry";

// Only init is replaced: the test must not start a real client.
vi.mock("@sentry/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/react")>()),
  init: vi.fn(),
  addEventProcessor: vi.fn(),
}));

const DSN = "https://public@o1.ingest.us.sentry.io/2";

afterEach(() => {
  resetErrorReporter();
  vi.restoreAllMocks();
  vi.mocked(Sentry.init).mockClear();
  vi.mocked(Sentry.addEventProcessor).mockClear();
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

  it("puts every PR review environment in one environment, preview", () => {
    expect(sentryEnvironment("harbor-master-pr-12")).toEqual({
      environment: "preview",
      tags: { railway_environment: "harbor-master-pr-12" },
    });
    expect(sentryEnvironment("pr-7").environment).toBe("preview");
    expect(sentryEnvironment("staging")).toEqual({ environment: "staging", tags: {} });
    expect(sentryEnvironment("production")).toEqual({ environment: "production", tags: {} });
    expect(sentryEnvironment("")).toEqual({ environment: "development", tags: {} });
    const o = sentryOptions({ dsn: DSN, environment: "harbor-master-pr-12" })!;
    expect(o.environment).toBe("preview");
    expect(o.initialScope).toEqual({ tags: { railway_environment: "harbor-master-pr-12" } });
    expect(o.tracesSampleRate).toBe(1.0);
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
    expect(targets).toHaveLength(1);
    const first = targets[0] as RegExp;
    expect(first.test("/api/v1/me")).toBe(true);
    expect(first.test("//evil.example/api")).toBe(false);
    expect(first.test(`https://api.stripe.com/x?return_url=${window.location.origin}`)).toBe(false);
  });
});

describe("installSentry", () => {
  it("reads the build's variables when no env is given (none in the tests: off)", () => {
    expect(installSentry()).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it("does not start Sentry without a DSN", () => {
    expect(installSentry({})).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it("starts Sentry with a DSN", () => {
    expect(installSentry({ dsn: DSN, environment: "staging" })).toBe(true);
    expect(Sentry.init).toHaveBeenCalledWith(expect.objectContaining({ dsn: DSN, environment: "staging" }));
    expect(Sentry.addEventProcessor).toHaveBeenCalledWith(scrubReplayEvent);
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

  it("sends a recoverable error to the browser error reporter too", async () => {
    const reports: unknown[] = [];
    server.use(
      http.post(`${window.location.origin}/api/v1/client-errors`, async ({ request }) => {
        reports.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    installErrorReporter({ enabled: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    reactRootErrorHooks.onRecoverableError(new Error("recovered"), { componentStack: "" });
    await waitFor(() => expect(reports).toHaveLength(1));
    expect(reports[0]).toMatchObject({ message: "recovered" });
  });

  it("writes a caught error to the console only", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    reactRootErrorHooks.onCaughtError(new Error("caught"), { componentStack: "" });
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe("no secret from a URL reaches Session Replay", () => {
  const url = "https://staging.pierkeeper.com/provincetown/set-password?token=SECRET1&next=%2F";

  it("scrubUrlSecrets keeps the rest of the URL", () => {
    expect(scrubUrlSecrets(url)).toBe(
      "https://staging.pierkeeper.com/provincetown/set-password?token=[redacted]&next=%2F",
    );
    expect(scrubUrlSecrets("/verify-email?a=1&token=T2#code=C3")).toBe(
      "/verify-email?a=1&token=[redacted]#code=[redacted]",
    );
    expect(scrubUrlSecrets("/vessels?page=2")).toBe("/vessels?page=2");
  });

  it("scrubs the meta event and the custom events of a recording", () => {
    const meta = scrubRecordingEvent({ type: 4, data: { href: url, width: 1 } });
    expect(JSON.stringify(meta)).not.toContain("SECRET1");
    const span = scrubRecordingEvent({
      type: 5,
      data: { tag: "performanceSpan", payload: { op: "navigation.push", description: url, data: { to: url } } },
    });
    expect(JSON.stringify(span)).not.toContain("SECRET1");
    const dom = { type: 2, data: { node: { text: "x" } } };
    expect(scrubRecordingEvent(dom)).toBe(dom);
  });

  it("scrubs the URLs of the replay event", () => {
    const e = scrubReplayEvent({
      type: "replay_event",
      urls: [url],
      request: { url },
    } as unknown as Sentry.Event) as Sentry.Event & { urls: string[] };
    expect(JSON.stringify(e)).not.toContain("SECRET1");
    const plain = scrubReplayEvent({ message: "x" });
    expect(plain).toEqual({ message: "x" });
  });
});
