import { describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { AuthProvider, useAuth } from "./AuthProvider";
import { server, defaultMe } from "../test/server";

// A network failure on the first read of the viewer ("TypeError: Failed to fetch" in Sentry,
// production, December 8, 2026). The page must not throw an unhandled error, and it must read
// the viewer again. Vitest fails a test on an unhandled rejection, so these tests also prove
// that the error does not escape.
function Probe() {
  const { me, loading } = useAuth();
  return <p>{loading ? "loading" : me?.email ?? "nobody"}</p>;
}

const ME = "*/api/v1/auth/me";

describe("AuthProvider after a network failure", () => {
  it("reads the viewer again after a pause, with no unhandled error", async () => {
    let calls = 0;
    server.use(
      http.get(ME, () => {
        calls += 1;
        return calls === 1 ? HttpResponse.error() : HttpResponse.json(defaultMe);
      }),
    );
    render(<AuthProvider><Probe /></AuthProvider>);
    expect(await screen.findByText(defaultMe.email, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it("reads the viewer again at once when the browser is online again", async () => {
    let calls = 0;
    server.use(
      http.get(ME, () => {
        calls += 1;
        return calls === 1 ? HttpResponse.error() : HttpResponse.json(defaultMe);
      }),
    );
    render(<AuthProvider><Probe /></AuthProvider>);
    await vi.waitFor(() => expect(calls).toBe(1));
    expect(screen.getByText("loading")).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    // Well before the first pause of one second ends.
    expect(await screen.findByText(defaultMe.email, {}, { timeout: 500 })).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});
