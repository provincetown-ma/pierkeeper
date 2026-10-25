import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// A standalone vitest config does NOT inherit vite.config.ts's plugins, so the
// React plugin must be registered here too — otherwise JSX won't transform.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    // Give jsdom a real origin so the API client's relative base ("/api/v1")
    // resolves to an absolute URL (the browser resolves against window.location;
    // undici's Request can't resolve a bare path). Doubles as the tenant host.
    environmentOptions: { jsdom: { url: "http://provincetown.localhost/" } },
    globals: true,
    setupFiles: ["src/test/setup.ts"],
    css: false,
    // A test must outlive the longest wait inside it. asyncUtilTimeout (setup.ts) is 5s, so
    // this has to exceed that, or the test dies first and reports a timeout instead of the
    // useful "Unable to find X" with the rendered DOM.
    testTimeout: 15000,
    hookTimeout: 15000,
    // Coverage floors, enforced by CI (`vitest run --coverage`). Measured 2026-10-24 at
    // 91.1% lines and statements, 83.3% branches, 76.9% functions. Raise them when coverage
    // rises; never lower them to make a change pass (AGENTS.md, convention #17).
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/**/*.test.*", "src/test/**"],
      reporter: ["text-summary", "lcov"],
      thresholds: { lines: 90, statements: 90, branches: 82, functions: 76 },
    },
  },
});
