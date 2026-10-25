/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The web build, sent with each browser error report (lib/errorReporter.ts). */
  readonly VITE_RELEASE?: string;
}
