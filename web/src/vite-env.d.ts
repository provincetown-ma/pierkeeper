/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The web build, sent with each browser error report (lib/errorReporter.ts). */
  readonly VITE_RELEASE?: string;
  /** The DSN of the pierkeeper-frontend project in Sentry. Empty: Sentry is off (lib/sentry.ts). */
  readonly VITE_SENTRY_DSN?: string;
  /** The Railway environment: "production", "staging", or a PR review environment. */
  readonly VITE_SENTRY_ENVIRONMENT?: string;
}
