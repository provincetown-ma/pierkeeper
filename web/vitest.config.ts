import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// A standalone vitest config does NOT inherit vite.config.ts's plugins, so the
// React plugin must be registered here too — otherwise JSX won't transform.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    // Give jsdom a real origin so the API client's relative base resolves to an absolute
    // URL (undici's Request can't resolve a bare path). The app reads the town from the
    // first path segment, as in production, so the tests run inside /provincetown.
    environmentOptions: { jsdom: { url: "http://localhost/provincetown/" } },
    globals: true,
    setupFiles: ["src/test/setup.ts"],
    css: false,
    // A test must outlive the longest wait inside it. asyncUtilTimeout (setup.ts) is 5s, so
    // this has to exceed that, or the test dies first and reports a timeout instead of the
    // useful "Unable to find X" with the rendered DOM.
    testTimeout: 15000,
    hookTimeout: 15000,
    // Coverage floors, enforced by CI (`vitest run --coverage`). Vitest 4+ measures with
    // AST-aware v8 remapping: it counts executable statements, not every source line (8,099
    // lines where Vitest 2 counted 21,341), so JSX markup no longer reads as covered just by
    // rendering. The same code and tests measured 91.1/91.1/83.3/76.9 under Vitest 2 and
    // 85.1/82.7/76.3/80.5 (lines/statements/branches/functions) under Vitest 5 on
    // 2026-10-25; the floors were re-based to the new method then, not lowered for a change.
    // Raise them when coverage rises; never lower them to make a change pass (AGENTS.md,
    // convention #17).
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/**/*.test.*", "src/test/**"],
      reporter: ["text-summary", "lcov"],
      thresholds: { lines: 85, statements: 82, branches: 76, functions: 80 },
    },
  },
});
