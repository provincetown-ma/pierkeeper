import React, { Component, type ErrorInfo, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import { installMockFetch } from "./fetchInterceptor";
import { ConsoleNavigationApp } from "./prototypes/console-navigation/ConsoleNavigationApp";
import "./mock.css";

class MockErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Mock runtime error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, fontFamily: "ui-monospace, monospace", maxWidth: 800, margin: "40px auto", background: "#fff1f2", border: "1px solid #fecdd3", borderRadius: 12, color: "#881337" }}>
          <h1 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>Prototype render error</h1>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{this.state.error.message}{"\n\n"}{this.state.error.stack}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

installMockFetch();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MockErrorBoundary>
      <ConsoleNavigationApp />
    </MockErrorBoundary>
  </React.StrictMode>,
);
