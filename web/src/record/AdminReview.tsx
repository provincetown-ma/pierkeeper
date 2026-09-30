import { useCallback, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { requiredAtSubmit } from "../lib/fieldRequirement";
import { geo, parsePoint, type Point } from "../lib/geojson";
import { circlePolygon } from "../lib/circle";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import type { MapData } from "../map/useMapData";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { TextField } from "../ui/TextField";
import { DynamicField, type FieldKind } from "../ui/DynamicField";

type Detail = components["schemas"]["AdminApplicationDetail"];
type ProposeRequest = components["schemas"]["ProposeRequest"];
type AssignRequest = components["schemas"]["AssignRequest"];

// A harbormaster-assigned field of the record's permit type (the harbormaster fills it at grant).
export type HMField = { id?: string; label: string; type: string; requirement?: string; options?: string[] };

// A mooring application has a non-empty kind (point / claim_existing); other permit types
// have an empty kind and need no map.
const isMooring = (d: Detail) => !!d.kind;

// AdminReview is the harbormaster's decision on a pending record: Approve (the one terminal
// action; for a mooring it places the mooring at the pin), Propose changes (moorings), Reject
// and Waitlist, plus the harbormaster-assigned fields and, for a mooring, the placement map with
// a draggable pin. Admin view only.
export function AdminReview({
  detail,
  mapData,
  hmFields,
  brand,
  onChanged,
  onEditProfile,
}: {
  detail: Detail;
  mapData: MapData | null;
  hmFields: HMField[];
  brand: string;
  onChanged: () => void;
  onEditProfile: () => void;
}) {
  const id = detail.id;
  const flash = useFlash();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const proposedMarkerRef = useRef<maplibregl.Marker | null>(null);
  const [proposed, setProposed] = useState<{ lng: number; lat: number } | null>(() => parsePoint(detail.point));
  const [validity, setValidity] = useState<{ valid: boolean; reasons: string[] } | null>(null);
  const [permit, setPermit] = useState("");
  const [hmValues, setHmValues] = useState<Record<string, unknown>>({});
  const [grantPrompt, setGrantPrompt] = useState(false);
  const mooring = isMooring(detail);
  const profileComplete = detail.applicant.profileComplete;
  const load = onChanged;

  const validate = useCallback(async (lng: number, lat: number) => {
    const point: Point = { type: "Point", coordinates: [lng, lat] };
    const { data } = await api.POST("/moorings/validate", { body: { point: geo(point) } });
    if (data) setValidity(data as { valid: boolean; reasons: string[] });
  }, []);

  // Create the mooring map once, after mapData is loaded.
  const ready = mooring && mapData != null;
  useEffect(() => {
    if (!containerRef.current || mapRef.current || !ready) return;
    const requested = proposed; // initial proposed = requested point (if any)
    const center: [number, number] = requested
      ? [requested.lng, requested.lat]
      : [mapData!.settings.centerLng ?? -70.5, mapData!.settings.centerLat ?? 42.3];
    const map = new maplibregl.Map({ container: containerRef.current, style: osmStyle, center, zoom: mapData!.settings.defaultZoom ?? 14 });
    map.addControl(new maplibregl.NavigationControl({}), "top-right");
    mapRef.current = map;
    map.on("load", () => {
      addSatelliteToggle(map);
      renderHarborLayers(map, mapData!, brand);
      if (requested) {
        const m = new maplibregl.Marker({ color: brand, draggable: true }).setLngLat([requested.lng, requested.lat]).addTo(map);
        m.on("dragend", () => {
          const ll = m.getLngLat();
          setProposed({ lng: ll.lng, lat: ll.lat });
          void validate(ll.lng, ll.lat);
        });
        proposedMarkerRef.current = m;
        void validate(requested.lng, requested.lat);
      }
    });
    return () => {
      map.remove();
      mapRef.current = null;
      proposedMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // The candidate/proposed swing circle: a preview sized by the application's vessel LOA +
  // the harbor's swing allowance, recolored by the live placement validity. Preview only —
  // the server is authoritative at grant.
  const loaFt = detail.vessel?.lengthFt ?? detail.vesselSnapshot?.loaFt ?? null;
  const radiusM = loaFt != null ? loaFt * 0.3048 + (mapData?.settings.mooringSwingAllowanceM ?? 5) : null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    const color = validity == null ? brand : validity.valid ? "#16a34a" : "#dc2626";
    const circle = proposed && radiusM ? circlePolygon(proposed.lng, proposed.lat, radiusM) : null;
    const fc: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: circle ? [circle] : [] };

    const src = map.getSource("proposed-circle") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(fc as GeoJSON.GeoJSON);
    else map.addSource("proposed-circle", { type: "geojson", data: fc as GeoJSON.GeoJSON });

    if (!map.getLayer("proposed-circle-fill"))
      map.addLayer({ id: "proposed-circle-fill", type: "fill", source: "proposed-circle", paint: { "fill-color": color, "fill-opacity": 0.15 } });
    else map.setPaintProperty("proposed-circle-fill", "fill-color", color);
    if (!map.getLayer("proposed-circle-line"))
      map.addLayer({ id: "proposed-circle-line", type: "line", source: "proposed-circle", paint: { "line-color": color, "line-width": 2 } });
    else map.setPaintProperty("proposed-circle-line", "line-color", color);
  }, [proposed, validity, radiusM, brand]);

  // ── Actions ────────────────────────────────────────────────────────────────
  // Simple, empty-body transitions each map to their own typed endpoint. (Approve is
  // no longer a simple transition — it now grants directly; see `grant()`.)
  type SimpleVerb = "reject" | "waitlist";
  function simpleCall(verb: SimpleVerb) {
    switch (verb) {
      case "reject":
        return api.POST("/admin/applications/{id}/reject", { params: { path: { id } }, body: {} });
      case "waitlist":
        return api.POST("/admin/applications/{id}/waitlist", { params: { path: { id } }, body: {} });
    }
  }

  async function simpleAction(verb: SimpleVerb, successMsg: string) {
    await apiCall(() => simpleCall(verb), {
      flash,
      success: successMsg,
      errors: { 409: "That action isn't allowed from the current status." },
      // Stay on the record: it is the one page for this permit at every stage.
      onSuccess: () => void load(),
    });
  }

  async function propose() {
    if (!proposed) {
      flash.error("Drag the pin to the spot you want to propose.");
      return;
    }
    const point: Point = { type: "Point", coordinates: [proposed.lng, proposed.lat] };
    const body: ProposeRequest = { point: geo(point), permitNumber: permit || undefined };
    await apiCall(() => api.POST("/admin/applications/{id}/propose", { params: { path: { id } }, body }), {
      flash,
      success: "Proposal sent to the applicant.",
      errors: {
        422: "That location isn't allowed — move the pin to valid water.",
        409: "Can't propose from the current status.",
      },
      onSuccess: () => void load(),
    });
  }

  // Grant — mooring apps assign at the pin (optional moved point); non-mooring apps
  // grant with just a permit number. `conditional` grants despite an incomplete
  // applicant profile (the permit is flagged conditional, clearing when they finish).
  async function grant(conditional = false) {
    // Every permit carries a number the HM assigns at grant (it's also the mooring's map name).
    if (!permit.trim()) {
      flash.error("Assign a permit number before granting.");
      return;
    }
    const point: Point | null =
      mooring && proposed ? { type: "Point", coordinates: [proposed.lng, proposed.lat] } : null;
    const body: AssignRequest = { permitNumber: permit.trim(), point: point ? geo(point) : undefined };
    if (conditional) body.conditional = true;
    if (hmFields.length > 0) body.fieldValues = hmValues;

    const { response } = await api.POST("/admin/applications/{id}/grant", { params: { path: { id } }, body });
    if (response.status === 200 || response.status === 204) {
      flash.success(
        conditional ? "Granted conditionally — the applicant must complete their profile." : "Permit granted.",
      );
      // Stay on the record: the new permit number, its invoice and the activity appear here.
      void load();
      return;
    }
    if (response.status === 422) {
      flash.error("That location isn't allowed — move the pin to valid water.");
      return;
    }
    if (response.status === 400) {
      flash.error("Fill in the required harbormaster-assigned fields.");
      return;
    }
    if (response.status === 409) {
      // A non-conditional grant on an incomplete profile is refused — surface the
      // choice to grant conditionally or fill the applicant's info in first.
      if (!conditional && profileComplete === false) {
        setGrantPrompt(true);
        return;
      }
      flash.error("Approve the application first, or the spot is already taken.");
      return;
    }
    flash.error("Could not grant the permit.");
  }

  const status = detail.status;
  // Pending = the harbormaster may still act. `approved` is kept only as the waitlist
  // offer-accept landing state, but it is still actionable.
  const isPending = ["submitted", "under_review", "approved", "awaiting_applicant"].includes(status);
  const requestedText = proposed ? `${proposed.lat.toFixed(5)}, ${proposed.lng.toFixed(5)}` : null;

  return (
    <>
      {/* Action bar */}
      <Card className="p-4 mb-5">
        <div className="flex flex-wrap items-end gap-2">
          {/* Pending statuses: Approve is the single terminal action (= grant). For a
              mooring it places/assigns at the current pin (requested, or HM-dragged =
              "approve with changes"); for a non-mooring it issues the permit with an
              optional permit number. No separate Start-review / Approve-then-grant step. */}
          {isPending && (
            <>
              <TextField
                label={mooring ? "Permit number (required — the mooring's name)" : "Permit number (required)"}
                value={permit}
                onChange={(e) => setPermit(e.target.value)}
                placeholder={mooring ? "e.g. M-2026-014" : "e.g. KR-2026-014"}
              />
              <Button onClick={() => void grant()}>
                {mooring ? "Approve & place mooring" : "Approve & issue permit"}
              </Button>
              {profileComplete === false && (
                <Button variant="secondary" onClick={() => void grant(true)}>Grant conditionally</Button>
              )}
              {mooring && (
                <Button variant="secondary" onClick={() => void propose()}>Propose changes</Button>
              )}
              <Button variant="secondary" onClick={() => void simpleAction("reject", "Rejected.")}>Reject</Button>
              {(status === "submitted" || status === "under_review") && (
                <Button variant="secondary" onClick={() => void simpleAction("waitlist", "Moved to the waitlist.")}>
                  Waitlist
                </Button>
              )}
            </>
          )}
          {status === "granted" && (
            <span className="text-sm text-slate-500">Permit issued. Its number, payments and revoke are below.</span>
          )}
          {status === "proposed" && (
            <span className="text-sm text-slate-500">Proposed — awaiting the applicant's response.</span>
          )}
        </div>
        {isPending && hmFields.length > 0 && (
          <div className="mt-3 space-y-2 border-t pt-3">
            <p className="text-sm font-medium text-slate-700">Harbormaster-assigned fields</p>
            {hmFields.map((f) => (
              <DynamicField
                key={f.id}
                field={{
                  key: f.id!,
                  label: f.label,
                  type: f.type as FieldKind,
                  required: requiredAtSubmit(f.requirement),
                  options: f.options ?? undefined,
                }}
                value={hmValues[f.id!]}
                onChange={(v) => setHmValues((prev) => ({ ...prev, [f.id!]: v }))}
                idPrefix="hm-field"
              />
            ))}
          </div>
        )}
        {grantPrompt && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">The applicant's profile is incomplete.</p>
            <p className="mt-0.5">
              Grant conditionally (they must finish their profile to finalize the permit), or fill in
              their info below first.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button onClick={() => { setGrantPrompt(false); void grant(true); }}>Grant conditionally</Button>
              <Button
                variant="secondary"
                onClick={() => { setGrantPrompt(false); onEditProfile(); }}
              >
                Fill in their info
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Placement map (mooring apps only) */}
      {mooring && (
        <Card className="mb-5 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-500">Placement</h2>
          <p className="text-xs text-slate-400">
            {detail.point
              ? "Drag the pin to move the mooring before granting. Placement is re-checked on grant."
              : "This is a claim of an existing mooring; granting keeps its location."}
          </p>
          <div ref={containerRef} className="h-[420px] w-full overflow-hidden rounded-lg border" />
          {requestedText && <p className="text-xs text-slate-500">Pin: {requestedText}</p>}
          {validity && (
            <div className={`text-xs ${validity.valid ? "text-green-600" : "text-red-600"}`}>
              {validity.valid ? "✓ valid location" : `✗ ${validity.reasons.join(", ") || "invalid"}`}
            </div>
          )}
        </Card>
      )}

    </>
  );
}
