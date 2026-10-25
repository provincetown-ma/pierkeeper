import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { installErrorReporter } from "./lib/errorReporter";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import "maplibre-gl/dist/maplibre-gl.css";
import "./index.css";

// Report unhandled browser errors to the server (POST /api/v1/client-errors).
installErrorReporter();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
);
