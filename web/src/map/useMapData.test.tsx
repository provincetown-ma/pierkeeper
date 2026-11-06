import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../test/server";
import { useMapData, refetchMapData } from "./useMapData";
import { syncContextFromLocation } from "../tenant/context";

const settings = { defaultZoom: 13, defaultReservedRadiusM: 15, ownershipVisibility: "occupancy_only" };
const empty = { type: "FeatureCollection", features: [] };

function Reader({ name }: { name: string }) {
  const { data, loading } = useMapData();
  return <p>{`${name}: ${loading ? "loading" : String(data?.settings.defaultZoom ?? "none")}`}</p>;
}

// serveMap answers GET /map with the given zoom and counts the requests.
function serveMap(zoom: () => number) {
  const calls = { n: 0 };
  server.use(
    http.get("*/api/v1/map", () => {
      calls.n++;
      return HttpResponse.json({ settings: { ...settings, defaultZoom: zoom() }, restrictedAreas: empty, moorings: empty, mooringFields: empty });
    }),
  );
  return calls;
}

describe("useMapData", () => {
  it("shares one request between the callers mounted at the same time", async () => {
    const calls = serveMap(() => 13);
    render(
      <>
        <Reader name="a" />
        <Reader name="b" />
      </>,
    );
    expect(await screen.findByText("a: 13")).toBeInTheDocument();
    expect(screen.getByText("b: 13")).toBeInTheDocument();
    expect(calls.n).toBe(1);
  });

  it("refetch updates every caller", async () => {
    let zoom = 13;
    const calls = serveMap(() => zoom);
    render(
      <>
        <Reader name="a" />
        <Reader name="b" />
      </>,
    );
    await screen.findByText("a: 13");
    zoom = 16;
    await refetchMapData();
    await waitFor(() => expect(screen.getByText("a: 16")).toBeInTheDocument());
    expect(screen.getByText("b: 16")).toBeInTheDocument();
    expect(calls.n).toBe(2);
  });

  it("reads fresh after the last caller unmounts", async () => {
    let zoom = 13;
    const calls = serveMap(() => zoom);
    const first = render(<Reader name="a" />);
    await screen.findByText("a: 13");
    first.unmount();
    zoom = 15;
    render(<Reader name="b" />);
    expect(await screen.findByText("b: 15")).toBeInTheDocument();
    expect(calls.n).toBe(2);
  });

  it("reads the map of the town where a new caller subscribes (setup.ts moves back after)", async () => {
    const paths: string[] = [];
    server.use(
      http.get("*/api/v1/map", ({ request }) => {
        paths.push(new URL(request.url).pathname);
        return HttpResponse.json({ settings, restrictedAreas: empty, moorings: empty, mooringFields: empty });
      }),
    );
    const first = render(<Reader name="a" />);
    await screen.findByText("a: 13");
    // A caller of the old town is still mounted: the store of the old town is not reused.
    window.history.pushState(null, "", "/gloucester/");
    syncContextFromLocation();
    render(<Reader name="b" />);
    expect(await screen.findByText("b: 13")).toBeInTheDocument();
    expect(paths).toEqual(["/provincetown/api/v1/map", "/gloucester/api/v1/map"]);
    first.unmount();
  });
});
