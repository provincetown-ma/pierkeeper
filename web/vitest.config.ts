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
  },
});
