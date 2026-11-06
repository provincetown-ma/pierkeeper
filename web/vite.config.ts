import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: false,
      },
      // A town's API: /provincetown/api/v1/... The backend strips the town.
      "^/[a-z0-9-]+/api/": { target: "http://localhost:8080", changeOrigin: false },
    },
  },
});
