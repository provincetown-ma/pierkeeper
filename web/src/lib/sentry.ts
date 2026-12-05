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

export type SentryEnv = {
  dsn?: string;
  environment?: string;
  release?: string;
};

/** The options for Sentry.init, or null when Sentry is off. */
export function sentryOptions(env: SentryEnv): Sentry.BrowserOptions | null {
  if (!env.dsn) return null;
  const environment = env.environment || "development";
  const production = environment === "production";
  return {
    dsn: env.dsn,
    environment,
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
      Sentry.replayIntegration(),
    ],
    // Production samples 10 percent of the traces. Staging samples all of them, so that
    // the person who checks a change sees its trace.
    tracesSampleRate: production ? 0.1 : 1.0,
    // The API is on the same origin: its requests carry the trace to the Go server.
    tracePropagationTargets: [/^\/(?!\/)/, window.location.origin],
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
 * replaces React's default, so each one also does what the default did: an uncaught error
 * goes to the browser error reporter, and each error is written to the console.
 */
export const reactRootErrorHooks = {
  onUncaughtError: Sentry.reactErrorHandler((error, info) => {
    console.error(error);
    reportError(error, { componentStack: info.componentStack ?? undefined });
  }),
  onCaughtError: Sentry.reactErrorHandler((error) => console.error(error)),
  onRecoverableError: Sentry.reactErrorHandler((error) => console.error(error)),
};
