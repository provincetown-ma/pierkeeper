import * as Sentry from "@sentry/react";
import { reportError } from "./errorReporter";

// Sentry in the browser (the pierkeeper-frontend project). It records each unhandled error,
// each error that React catches (main.tsx gives the React 19 root hooks to Sentry), a trace
// of each page load and API call, and a Session Replay of each session that has an error.
//
// The browser error reporter (lib/errorReporter.ts) stays: the server alert for a spike of
// browser errors counts its reports.
//
// The DSN, the environment and the release come from the build (backend/Dockerfile). An
// empty DSN (local development, the tests) turns Sentry off.

// A secret in a URL query: ?token=… on set-password and verify-email, and the like.
const SECRET_QUERY = /([?&#](?:token|password|code|key|secret|session)=)[^&#\s"']*/gi;

/** Replace the value of each secret query parameter in s. */
export function scrubUrlSecrets(s: string): string {
  return s.replace(SECRET_QUERY, "$1[redacted]");
}

/** Apply scrubUrlSecrets to every string inside a value (a replay event's data). */
function scrubDeep<T>(value: T): T {
  if (typeof value === "string") return scrubUrlSecrets(value) as T;
  if (Array.isArray(value)) return value.map(scrubDeep) as T;
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) (value as Record<string, unknown>)[k] = scrubDeep(v);
  }
  return value;
}

/**
 * Session Replay records window.location.href and the navigation URLs itself, and it does
 * not use dataCollection. So each recording event (beforeAddRecordingEvent) and each
 * replay event (an event processor) loses its secrets here.
 */
export function scrubRecordingEvent<T extends { type: number; data: unknown }>(event: T): T {
  // 4 = the meta event (data.href); 5 = a custom event (breadcrumbs and spans with URLs).
  if (event.type === 4 || event.type === 5) event.data = scrubDeep(event.data);
  return event;
}

export function scrubReplayEvent(event: Sentry.Event): Sentry.Event {
  if (event.type === "replay_event") {
    const replay = event as Sentry.Event & { urls?: string[] };
    if (replay.urls) replay.urls = replay.urls.map(scrubUrlSecrets);
  }
  if (event.request?.url) event.request.url = scrubUrlSecrets(event.request.url);
  return event;
}

export type SentryEnv = {
  dsn?: string;
  environment?: string;
  release?: string;
};

/**
 * The Sentry environment for a Railway environment name. Every PR review environment
 * ("harbor-master-pr-12") is "preview", the same rule as previewdb.IsPreview and
 * errorreport.Environment on the server; the tag railway_environment names the PR.
 */
export function sentryEnvironment(railwayName?: string): { environment: string; tags: Record<string, string> } {
  const n = (railwayName ?? "").trim().toLowerCase();
  if (!n) return { environment: "development", tags: {} };
  if (n !== "staging" && n !== "production" && (n.includes("-pr-") || n.startsWith("pr-"))) {
    return { environment: "preview", tags: { railway_environment: railwayName!.trim() } };
  }
  return { environment: railwayName!.trim(), tags: {} };
}

/** The options for Sentry.init, or null when Sentry is off. */
export function sentryOptions(env: SentryEnv): Sentry.BrowserOptions | null {
  if (!env.dsn) return null;
  const { environment, tags } = sentryEnvironment(env.environment);
  const production = environment === "production";
  return {
    dsn: env.dsn,
    environment,
    initialScope: { tags },
    release: env.release || undefined,
    // The pages show residents' personal data, and some links carry a token in the query
    // (?token= on set-password and verify-email). Sentry gets none of it.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    integrations: [
      Sentry.browserTracingIntegration(),
      // Replay masks all text and every input, and blocks all media, by default. Keep it so.
      Sentry.replayIntegration({ beforeAddRecordingEvent: scrubRecordingEvent }),
    ],
    // Production samples 10 percent of the traces. Staging samples all of them, so that
    // the person who checks a change sees its trace.
    tracesSampleRate: production ? 0.1 : 1.0,
    // The API is on the same origin: its requests carry the trace to the Go server. Only a
    // path: a string target would also match any URL that contains it.
    tracePropagationTargets: [/^\/(?!\/)/],
    // A replay only of a session that has an error.
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
  };
}

/** Start Sentry once (main.tsx), before the app renders. Returns true when it is on. */
export function installSentry(env: SentryEnv = buildEnv()): boolean {
  const options = sentryOptions(env);
  if (!options) return false;
  Sentry.init(options);
  Sentry.addEventProcessor(scrubReplayEvent);
  return true;
}

function buildEnv(): SentryEnv {
  return {
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT,
    release: import.meta.env.VITE_RELEASE,
  };
}

/**
 * The React 19 root hooks (createRoot options). Each one sends the error to Sentry. A hook
 * replaces React's default, so each one also does what the default did: an uncaught or a
 * recoverable error goes to the browser error reporter, and each error goes to the console.
 * A caught error reaches the reporter through ErrorBoundary.componentDidCatch.
 */
export const reactRootErrorHooks = {
  onUncaughtError: Sentry.reactErrorHandler((error, info) => {
    console.error(error);
    reportError(error, { componentStack: info.componentStack ?? undefined });
  }),
  onCaughtError: Sentry.reactErrorHandler((error) => console.error(error)),
  // React's default sent a recoverable error to window "error", so the reporter saw it.
  onRecoverableError: Sentry.reactErrorHandler((error) => {
    console.error(error);
    reportError(error);
  }),
};
