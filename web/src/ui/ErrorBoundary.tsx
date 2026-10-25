import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "../lib/errorReporter";

// The root error boundary. A render error used to blank the whole page with no trace.
// Now it is reported (lib/errorReporter) and the person sees what to do.
type State = { failed: boolean };

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, { componentStack: info.componentStack ?? undefined });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto mt-24 max-w-md px-4 text-center">
        <p className="text-lg font-semibold text-slate-900">Something went wrong. Reload the page.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
        >
          Reload the page
        </button>
      </div>
    );
  }
}
