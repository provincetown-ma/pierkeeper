// Sentry first, before any other module of the app runs (lib/sentry.ts).
import "./instrument";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installErrorReporter } from "./lib/errorReporter";
import { reactRootErrorHooks } from "./lib/sentry";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { ContextShell } from "./tenant/ContextShell";
import "maplibre-gl/dist/maplibre-gl.css";
import "./index.css";

// Report unhandled browser errors to the server (POST /api/v1/client-errors).
installErrorReporter();

ReactDOM.createRoot(document.getElementById("root")!, reactRootErrorHooks).render(
  <React.StrictMode>
    <ErrorBoundary>
      {/* The context (the root or one town) is above the router. The router lives under the
          town: /provincetown is its root. A change of town remounts it (tenant/ContextShell). */}
      <ContextShell>
        <App />
      </ContextShell>
    </ErrorBoundary>
  </React.StrictMode>,
);
