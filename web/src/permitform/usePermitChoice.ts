import { useEffect, useMemo, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { geo, type Point } from "../lib/geojson";
import { requiredAtSubmit } from "../lib/fieldRequirement";
import type { Place } from "../map/HarborMap";
import { useMapData } from "../map/useMapData";
import { pathLabel, unitOpen } from "../inventory/tree";

type ApplyType = components["schemas"]["ApplyPermitType"];
type Vessel = components["schemas"]["Vessel"];
type Feature = { geometry?: { type?: string; coordinates?: number[] } | null; properties?: Record<string, unknown> };

// Who is choosing: the harbormaster for a customer ("admin": the customer's saved boats, the
// harbormaster-assigned fields), or the person for themselves ("personal").
export type ChoiceMode = "admin" | "personal";

// The choice, in neutral words. Each form maps it onto its own request (IssueRequest, ApplyRequest).
export type PermitSelection = {
  permitTypeId: string;
  fieldValues: Record<string, unknown>;
  hmFieldValues: Record<string, unknown>;
  inventoryUnitId?: string;
  mooringId?: string; // an existing mooring
  point?: { [k: string]: unknown }; // a NEW mooring here
  vesselId?: string;
  vessel?: { name: string; type: string; loaFt?: number }; // a typed boat
};

// usePermitChoice is the ONE state for choosing a permit: what (the type), where (an existing
// mooring or inventory unit, or a new mooring placed on the map, checked live), the boat, and the answers.
// The admin issue form and the boater apply form both use it, with PermitChoice for the UI.
export function usePermitChoice({
  mode,
  customerId,
  loggedIn = false,
  presetSlug,
  presetMooringId,
  initialUnitId,
  presetVesselId,
}: {
  mode: ChoiceMode;
  customerId?: string | null;
  loggedIn?: boolean;
  presetSlug?: string | null;
  presetMooringId?: string | null;
  initialUnitId?: string | null; // a deep link from What's available: /apply/{slug}?unit={id}
  presetVesselId?: string | null;
}) {
  const [types, setTypes] = useState<ApplyType[]>([]);
  // The harbor (shared with the page's own map): its moorings are the places to choose from.
  const { data: mapData } = useMapData();
  const moorings = useMemo<Place[]>(() => {
    const fc = (mapData?.moorings ?? { features: [] }) as { features?: Feature[] };
    return (fc.features ?? [])
      .filter((f) => f.geometry?.type === "Point" && f.geometry.coordinates?.length)
      .map((f) => {
        const p = f.properties ?? {};
        return {
          id: String(p.id),
          label: String(p.label || "Mooring"),
          lng: f.geometry!.coordinates![0],
          lat: f.geometry!.coordinates![1],
          available: p.status === "available" || String(p.id) === presetMooringId,
        };
      });
  }, [mapData, presetMooringId]);
  const [vesselTypes, setVesselTypes] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);

  const [typeId, setTypeId] = useState("");
  const [unitId, setUnitId] = useState("");
  // The ?unit= link named a spot that is not open (or not in the type's tree).
  const [unitLinkStale, setUnitLinkStale] = useState(false);
  const [mooringId, setMooringId] = useState(presetMooringId ?? "");
  const [mooringMode, setMooringMode] = useState<"existing" | "new">("existing");
  const [newPoint, setNewPoint] = useState<{ lng: number; lat: number } | null>(null);
  const [placement, setPlacement] = useState<{ valid: boolean; reasons: string[]; radiusM?: number } | null>(null);

  // The boat: a saved one (admin: the customer's; personal: the signed-in person's, via the
  // picker), or a typed one.
  const [customerVessels, setCustomerVessels] = useState<Vessel[]>([]);
  const [vesselId, setVesselId] = useState("");
  const [vesselPresetError, setVesselPresetError] = useState(false);
  const [vesselsLoading, setVesselsLoading] = useState(false);
  const [pickedVessel, setPickedVessel] = useState<Vessel | null>(null);
  const [vesselName, setVesselName] = useState("");
  const [vesselType, setVesselType] = useState("");
  const [vesselLoa, setVesselLoa] = useState("");

  // Where the inventory browser should open, set from outside (a click on the harbor map). `seq`
  // grows on every focus, so the browser opens there again even for the same level.
  const [focus, setFocus] = useState<{ levelId: string | null; seq: number }>({ levelId: null, seq: 0 });

  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [hmAnswers, setHmAnswers] = useState<Record<string, unknown>>({});

  useEffect(() => {
    void Promise.all([api.GET("/apply/permit-types"), api.GET("/vessel-types")]).then(([t, vt]) => {
      const list = t.data ?? [];
      setTypes(list);
      setVesselTypes((vt.data ?? []).map((v) => v.name));
      // A deep link names the type; a mooring from the harbor editor names the mooring type.
      const preset = presetSlug
        ? list.find((x) => x.slug === presetSlug)
        : presetMooringId
          ? list.find((x) => x.spatialMode === "mooring")
          : undefined;
      if (preset) {
        setTypeId(preset.id);
        // The unit in the link is chosen only when the type sells it and it is still open.
        const unit = (preset.inventory?.nodes ?? []).find((n) => n.id === initialUnitId);
        if (preset.spatialMode === "inventory" && initialUnitId) {
          if (unit && unitOpen(unit)) setUnitId(unit.id);
          else setUnitLinkStale(true);
        }
      }
      setLoaded(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new boat changes the swing circle and the depth check: check the new mooring again.
  useEffect(() => {
    if (newPoint) void placeNew(newPoint.lng, newPoint.lat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedVessel?.id]);

  // The admin's customer: their saved boats (the ones used here), the first picked by default.
  useEffect(() => {
    if (mode !== "admin") return;
    setCustomerVessels([]);
    setVesselId("");
    setVesselPresetError(false);
    setVesselsLoading(false);
    if (!customerId) return;
    let current = true;
    setVesselsLoading(true);
    void api.GET("/admin/users/{id}/vessels", { params: { path: { id: customerId } } }).then(({ data, response }) => {
      if (!current) return;
      const vs = data ?? [];
      setCustomerVessels(vs);
      if (presetVesselId) {
        if (response.ok && vs.some((v) => v.id === presetVesselId && !v.removedAt)) setVesselId(presetVesselId);
        else setVesselPresetError(true);
      } else if (vs.length > 0) setVesselId(vs[0].id);
    }).catch(() => { if (current) setVesselPresetError(!!presetVesselId); })
      .finally(() => { if (current) setVesselsLoading(false); });
    return () => { current = false; };
  }, [mode, customerId, presetVesselId]);

  const type = types.find((t) => t.id === typeId);
  const needsVessel = !!type && (type.requiresVessel || type.spatialMode === "mooring");
  const savedVessel = mode === "admin" ? customerVessels.find((v) => v.id === vesselId) : pickedVessel;
  // A person applying without an account types the boat only for a mooring (as on the map); any
  // other boat-based permit asks them to sign in, so the boat is saved to their profile.
  const typedBoatAllowed = mode === "admin" || (!loggedIn && type?.spatialMode === "mooring");
  const loaFt = savedVessel?.lengthFt ?? (vesselLoa ? Number(vesselLoa) : undefined);
  const applicantFields = (type?.fields ?? []).filter((f) => f.id && !f.hmAssigned);
  const hmFields = (type?.fields ?? []).filter((f) => f.id && f.hmAssigned);
  const availableMoorings = moorings.filter((m) => m.available);
  // The inventory tree an inventory type sells, how many units are open in it, and the chosen
  // unit named by its path ("Town Beach › Rack 1 › Slot 2").
  const inventoryNodes = type?.spatialMode === "inventory" ? (type.inventory?.nodes ?? []) : [];
  const openUnitCount = inventoryNodes.filter(unitOpen).length;
  const chosenUnit = inventoryNodes.find((n) => n.id === unitId);
  const unitLabel = unitId && inventoryNodes.some((n) => n.id === unitId) ? pathLabel(inventoryNodes, unitId) : "";
  // A person may join a waitlist without a unit (the unit is assigned at grant); the
  // harbormaster issues now, so they always choose one.
  const unitRequired = type?.spatialMode === "inventory" && (mode === "admin" || type.state !== "waitlist");
  // The new mooring's swing circle: the server's radius when it gave one, else the boat's length
  // plus the harbor's allowance (a preview; the server sizes and checks it for real).
  const radiusM = placement?.radiusM ?? (loaFt ? loaFt * 0.3048 + (mapData?.settings.mooringSwingAllowanceM ?? 5) : null);

  // reloadTypes reads the permit types again, for example after the server says a spot was
  // just taken, so the browser shows it as taken.
  async function reloadTypes() {
    const { data } = await api.GET("/apply/permit-types");
    if (data) setTypes(data);
  }

  function chooseType(id: string) {
    setTypeId(id);
    setAnswers({});
    setHmAnswers({});
    setUnitId("");
    // The note about a stale ?unit= link belongs to the linked type only.
    setUnitLinkStale(false);
  }

  // choose sets the type and, for an inventory type, the unit and the level the browser opens
  // on, after the form has loaded (a click on the harbor map). A unit is chosen only when the
  // type sells it and it is open; with no open unit given, no unit stays chosen. It returns
  // false when the type is unknown or cannot be chosen. The browser opens again (focus.seq)
  // only when the type, the level or the unit changes, so a second click on the same group
  // keeps the person's filter.
  function choose(id: string, opts: { unitId?: string; levelId?: string } = {}): boolean {
    const t = types.find((x) => x.id === id);
    if (!t) return false;
    const closed = mode === "admin" ? t.soldOut : t.state === "closed";
    if (closed) return false;
    const nodes = t.spatialMode === "inventory" ? (t.inventory?.nodes ?? []) : [];
    const unit = opts.unitId ? nodes.find((n) => n.id === opts.unitId) : undefined;
    const nextUnit = unit && unitOpen(unit) ? unit.id : "";
    const wanted = opts.levelId ?? unit?.parentId ?? null;
    const nextLevel = wanted && nodes.some((n) => n.id === wanted) ? wanted : null;
    const typeChanged = id !== typeId;
    if (typeChanged) {
      chooseType(id);
      // A mooring placed for the old type does not belong to the new one.
      setMooringId("");
      setNewPoint(null);
      setPlacement(null);
    } else {
      setUnitLinkStale(false);
    }
    setUnitId(nextUnit);
    if (typeChanged || nextUnit !== unitId || nextLevel !== focus.levelId) {
      setFocus((f) => ({ levelId: nextLevel, seq: f.seq + 1 }));
    }
    return true;
  }

  async function placeNew(lng: number, lat: number) {
    setNewPoint({ lng, lat });
    setPlacement(null);
    const point: Point = { type: "Point", coordinates: [lng, lat] };
    // The person's own saved boat sizes the circle and the depth check on the server.
    const body: components["schemas"]["ValidateRequest"] = { point: geo(point) };
    if (mode === "personal" && pickedVessel) body.vesselId = pickedVessel.id;
    const { data } = await api.POST("/moorings/validate", { body });
    if (data) setPlacement({ valid: data.valid, reasons: data.reasons ?? [], radiusM: data.radiusM ?? undefined });
  }

  // The first thing still missing before the form can be sent, in words; null when complete.
  function missing(): string | null {
    if (vesselsLoading) return "Loading the customer's vessels.";
    if (vesselPresetError && !vesselId) return "The linked vessel is unavailable for this customer. Choose a vessel.";
    if (!type) return "Choose a permit.";
    if (type.spatialMode === "mooring") {
      if (mooringMode === "existing" && !mooringId) return "Choose a mooring, or place a new one.";
      if (mooringMode === "new" && !newPoint) return "Click the map where the new mooring goes.";
      if (mooringMode === "new" && placement && !placement.valid) return "Move the mooring to an allowed spot.";
    }
    if (unitRequired && !unitId) return "Choose a spot.";
    if (unitId && chosenUnit && !unitOpen(chosenUnit)) return "Choose another spot.";
    for (const f of applicantFields) {
      if (!requiredAtSubmit(f.requirement) || f.type === "boolean" || f.type === "document") continue;
      const v = answers[f.id!];
      if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) return `Fill in ${f.label}.`;
    }
    if (needsVessel && !savedVessel) {
      if (!typedBoatAllowed) return loggedIn ? "Choose your boat, or add one." : "Sign in to add your boat.";
      if (!vesselName.trim() || !vesselType.trim() || !(Number(vesselLoa) > 0)) return "Enter the boat's name, type and length.";
    }
    return null;
  }

  function selection(): PermitSelection {
    // A number arrives from its input as text, and the server checks types: send numbers as
    // numbers, yes/no as booleans, and leave out answers left empty.
    const typed = (fields: typeof applicantFields, vals: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const f of fields) {
        const v = vals[f.id!];
        if (f.type === "boolean") out[f.id!] = !!v;
        else if (v !== undefined && v !== "" && v !== null) out[f.id!] = f.type === "number" ? Number(v) : v;
      }
      return out;
    };
    const sel: PermitSelection = { permitTypeId: typeId, fieldValues: typed(applicantFields, answers), hmFieldValues: typed(hmFields, hmAnswers) };
    if (type?.spatialMode === "inventory" && unitId) sel.inventoryUnitId = unitId;
    if (type?.spatialMode === "mooring") {
      if (mooringMode === "existing" && mooringId) sel.mooringId = mooringId;
      if (mooringMode === "new" && newPoint) sel.point = geo({ type: "Point", coordinates: [newPoint.lng, newPoint.lat] });
    }
    if (needsVessel) {
      if (savedVessel) sel.vesselId = savedVessel.id;
      else if (typedBoatAllowed) sel.vessel = { name: vesselName.trim(), type: vesselType.trim(), loaFt: vesselLoa ? Number(vesselLoa) : undefined };
    }
    return sel;
  }

  function resetPlace() {
    setUnitId("");
    setMooringId("");
    setNewPoint(null);
    setPlacement(null);
    setAnswers({});
    setHmAnswers({});
  }

  return {
    vesselPresetError,
    vesselsLoading,
    mode,
    loggedIn,
    loaded,
    types,
    mapData,
    moorings,
    availableMoorings,
    vesselTypes,
    type,
    typeId,
    chooseType,
    choose,
    focus,
    unitId,
    setUnitId,
    inventoryNodes,
    unitLinkStale,
    reloadTypes,
    openUnitCount,
    unitLabel,
    mooringMode,
    setMooringMode,
    mooringId,
    setMooringId,
    newPoint,
    placement,
    placeNew,
    radiusM,
    needsVessel,
    typedBoatAllowed,
    customerVessels,
    vesselId,
    setVesselId,
    pickedVessel,
    setPickedVessel,
    savedVessel,
    vesselName,
    setVesselName,
    vesselType,
    setVesselType,
    vesselLoa,
    setVesselLoa,
    loaFt,
    applicantFields,
    hmFields,
    answers,
    setAnswers,
    hmAnswers,
    setHmAnswers,
    missing,
    selection,
    resetPlace,
  };
}

export type PermitChoiceState = ReturnType<typeof usePermitChoice>;
