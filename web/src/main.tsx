import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App";
import { installErrorReporter } from "./lib/errorReporter";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { basePath } from "./tenant/base";
import "maplibre-gl/dist/maplibre-gl.css";
import "./index.css";

// Report unhandled browser errors to the server (POST /api/v1/client-errors).
installErrorReporter();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {/* The router lives under the town: /provincetown is its root. */}
      <BrowserRouter basename={basePath || "/"}>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
);
