import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { components, InventoryRoot, InventoryTree } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { money, periodLabel, dollarsToCents, centsToDollars, formatMoment, PERIODS } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { slugify } from "../lib/slugify";
import { useAutosave } from "../lib/useAutosave";
import { useChangeTracker } from "../lib/useChangeTracker";
import { glCodeUsable } from "../lib/glCode";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { GLCodeSelect } from "../ui/GLCodeSelect";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { RestoreConflictDialog, type RestoreConflict } from "../ui/RestoreConflictDialog";
import { SaveStatus } from "../ui/SaveStatus";
import { useListDetail } from "../lib/useListDetail";
import { PermitMapEditor } from "../map/PermitMapEditor";
import { useMapData } from "../map/useMapData";
import { InventoryTreePicker } from "../inventory/InventoryTreePicker";
import { PermitLocations } from "../inventory/PermitLocations";
import { PermitsTabs } from "../inventory/PermitsTabs";
import { Tabs } from "../ui/Tabs";
import { DocumentConfigEditor } from "../ui/DocumentConfigEditor";
import type { DocumentConfig } from "../ui/DocumentField";
import { FeeSheetImportPanel } from "../permits/FeeSheetImportPanel";

type PermitTypeInput = components["schemas"]["PermitTypeInput"];
type GLCode = components["schemas"]["GLCode"];

type Geom = Record<string, unknown>;
type FieldType = "text" | "number" | "date" | "select" | "boolean" | "document";
type Requirement = "optional" | "required_to_submit" | "required_to_approve";
type Field = { id?: string; label: string; type: FieldType; requirement: Requirement; options: string[]; config?: Record<string, unknown>; hmAssigned: boolean };
type SpatialMode = "none" | "area" | "inventory" | "mooring";
type WaitlistMode = "none" | "always" | "when_full";
type CapacityMode = "unlimited" | "fixed" | "inventory";
type ExpirationMode = "billing_period" | "none" | "interval" | "calendar_year_end";
type IntervalUnit = "months" | "years";

// The server's permit-type read shape (from the OpenAPI contract). The mutable
// editor state below is a narrower local Draft, not this generated type.
type PermitType = components["schemas"]["PermitType"];

type Draft = {
  id: string | null;
  name: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  standardConditions: string;
  priceDollars: string; // flat: the fee; per_foot: the rate per foot
  waitlistFeeDollars: string;
  // Whether applying names a boat. Independent of spatialMode — kayak rack and dry
  // storage need a vessel without being placed on the harbor map.
  requiresVessel: boolean;
  pricingMode: string; // "flat" | "per_foot"
  minimumChargeDollars: string; // per_foot floor; ignored when flat

  glCodeId: string | null; // a gl_codes registry entry (picked/created via GLCodeSelect)
  active: boolean;
  // A new type turns Active on by itself when a usable GL code is chosen, until the admin
  // sets Active by hand. An existing type never changes by itself.
  activeTouched: boolean;
  billingPeriod: string;
  spatialMode: SpatialMode;
  areaGeom: Geom | null;
  capacityMode: CapacityMode;
  capacity: string;
  waitlistEnabled: boolean;
  waitlistMode: WaitlistMode;
  waitlistAutoOffer: boolean;
  expirationMode: ExpirationMode;
  expirationInterval: string; // the number input value, in expirationIntervalUnit
  expirationIntervalUnit: IntervalUnit;
  renewable: boolean;
  renewalGraceDays: string;
  fields: Field[];
  // The inventory nodes an inventory type sells from (each sells every unit under it).
  inventoryNodeIds: string[];
  // The nodes the type sold from when it was opened. The picker warns when one of them
  // is unchecked while permits hold units under it.
  savedInventoryNodeIds: string[];
};

// Months <-> the (number, unit) UI pair: prefer whole years when the months divide evenly.
function monthsToInterval(months: number): { value: string; unit: IntervalUnit } {
  if (months > 0 && months % 12 === 0) return { value: String(months / 12), unit: "years" };
  return { value: months > 0 ? String(months) : "1", unit: "months" };
}
function intervalToMonths(value: string, unit: IntervalUnit): number {
  const n = parseInt(value, 10);
  if (Number.isNaN(n) || n < 1) return 0;
  return unit === "years" ? n * 12 : n;
}

const FIELD_TYPES: FieldType[] = ["text", "number", "date", "select", "boolean", "document"];
const REQUIREMENT_OPTIONS: [Requirement, string][] = [["optional","Optional"],["required_to_submit","Required to submit"],["required_to_approve","Required to approve"]];
const SPATIAL_OPTIONS: [SpatialMode, string][] = [
  ["none", "Anywhere in town"],
  ["area", "One designated area"],
  ["inventory", "Locations and spots"],
];
const waitlistLabel = (m: WaitlistMode) =>
  m === "always" ? "waitlist: always" : m === "when_full" ? "waitlist: when full" : "no waitlist";

function blankDraft(): Draft {
  return {
    id: null, name: "", slug: "", slugTouched: false, description: "", standardConditions: "", priceDollars: "", waitlistFeeDollars: "", glCodeId: null, active: false, activeTouched: false,
    requiresVessel: false, pricingMode: "flat", minimumChargeDollars: "",
    billingPeriod: "one_time", spatialMode: "none", areaGeom: null,
    capacityMode: "unlimited", capacity: "1", waitlistEnabled: false, waitlistMode: "always", waitlistAutoOffer: false,
    expirationMode: "billing_period", expirationInterval: "1", expirationIntervalUnit: "years", renewable: false, renewalGraceDays: "0",
    fields: [], inventoryNodeIds: [], savedInventoryNodeIds: [],
  };
}

function toDraft(p: PermitType): Draft {
  return {
    id: p.id, name: p.name, slug: p.slug, slugTouched: true, description: p.description ?? "", standardConditions: p.standardConditions ?? "", priceDollars: centsToDollars(p.priceCents),
    requiresVessel: p.requiresVessel ?? false,
    pricingMode: p.pricingMode ?? "flat",
    minimumChargeDollars: centsToDollars(p.minimumChargeCents ?? 0),
    waitlistFeeDollars: centsToDollars(p.waitlistFeeCents ?? 0),
    glCodeId: p.glCodeId, active: p.active, activeTouched: true, billingPeriod: p.billingPeriod, spatialMode: p.spatialMode,
    areaGeom: p.areaGeom ?? null,
    capacityMode: p.capacityMode,
    capacity: (p.capacity > 0 ? p.capacity : 1).toString(),
    waitlistEnabled: p.waitlistMode !== "none",
    waitlistMode: p.waitlistMode === "none" ? "always" : p.waitlistMode,
    waitlistAutoOffer: p.waitlistAutoOffer,
    expirationMode: p.expirationMode,
    expirationInterval: monthsToInterval(p.expirationIntervalMonths).value,
    expirationIntervalUnit: monthsToInterval(p.expirationIntervalMonths).unit,
    renewable: p.renewable,
    renewalGraceDays: (p.renewalGraceDays ?? 0).toString(),
    fields: p.fields.map((f) => ({ id: f.id, label: f.label, type: f.type, requirement: (f.requirement ?? "optional") as Requirement, options: f.options ?? [], config: f.config, hmAssigned: !!f.hmAssigned })),
    inventoryNodeIds: p.inventoryNodeIds ?? [],
    savedInventoryNodeIds: p.inventoryNodeIds ?? [],
  };
}

function effectiveCapacityMode(d: Draft): CapacityMode {
  return d.spatialMode === "inventory" ? "inventory" : d.capacityMode === "inventory" ? "unlimited" : d.capacityMode;
}

function computePermitTypeErrors(
  d: Draft,
  glCodes: GLCode[],
  opts?: { editMode?: boolean; checkGlUsable?: boolean },
): Record<string, string> {
  const errs: Record<string, string> = {};
  const priceCents = dollarsToCents(d.priceDollars);
  if (!d.name.trim()) errs.name = "Name is required.";
  if (!d.glCodeId) errs.glCode = "GL code is required.";
  else if ((opts?.checkGlUsable ?? true) && d.active && !glCodeUsable(glCodes.find((c) => c.id === d.glCodeId))) {
    errs.glCode = "Choose a GL code before making this permit type active.";
  }
  if (!d.priceDollars.trim() || Number.isNaN(priceCents) || priceCents < 0) {
    errs.priceDollars = d.pricingMode === "per_foot"
      ? "Enter a valid per-foot rate (0 or more)."
      : "Enter a valid price (0 or more).";
  }
  const minimumChargeCents = dollarsToCents(d.minimumChargeDollars || "0");
  if (d.pricingMode === "per_foot" && (Number.isNaN(minimumChargeCents) || minimumChargeCents < 0)) {
    errs.minimumChargeDollars = "Enter a valid minimum (0 or more).";
  }

  const waitlistFeeCents = dollarsToCents(d.waitlistFeeDollars || "0");
  if (d.waitlistEnabled && (Number.isNaN(waitlistFeeCents) || waitlistFeeCents < 0)) {
    errs.waitlistFeeDollars = "Enter a valid fee (0 or more).";
  }

  const capacityMode = effectiveCapacityMode(d);
  const capacityNum = Math.round(Number(d.capacity));
  if (capacityMode === "fixed" && (!d.capacity.trim() || Number.isNaN(capacityNum) || capacityNum < 1)) {
    errs.capacity = "Enter a number of 1 or more.";
  }

  const expirationIntervalMonths = intervalToMonths(d.expirationInterval, d.expirationIntervalUnit);
  if (d.expirationMode === "interval" && expirationIntervalMonths < 1) {
    errs.expirationInterval = "Enter a number of 1 or more.";
  }
  const renewalGraceDays = Math.round(Number(d.renewalGraceDays || "0"));
  if (d.renewable && (Number.isNaN(renewalGraceDays) || renewalGraceDays < 0)) {
    errs.renewalGraceDays = "Enter a number of 0 or more.";
  }

  d.fields.forEach((f, i) => {
    if (!f.label.trim()) errs[`field.${i}.label`] = "Label is required.";
    if (f.type === "select" && f.options.filter((o) => o.trim()).length === 0) {
      errs[`field.${i}.options`] = "Add at least one option.";
    }
  });

  const trimmedSlug = d.slug.trim();
  if (trimmedSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedSlug)) {
    errs.slug = "Use lowercase letters, numbers, and hyphens.";
  }
  if ([...d.standardConditions.trim()].length > 5000) {
    errs.standardConditions = "Standard conditions must be 5000 characters or fewer.";
  }

  if (opts?.editMode) {
    if (d.spatialMode === "area" && !d.areaGeom) {
      errs.areaGeom = "Area mode needs a marker or zone on the map.";
    }
    if (d.spatialMode === "inventory" && d.inventoryNodeIds.length === 0) {
      errs.inventoryNodeIds = "Choose at least one location.";
    }
    const waitlistMode: WaitlistMode = d.waitlistEnabled ? d.waitlistMode : "none";
    if (waitlistMode === "when_full" && capacityMode === "unlimited") {
      errs.waitlistMode = "Choose a fixed number, or sell places, to use 'only when full'.";
    }
  }
  return errs;
}

function buildPermitTypeBody(d: Draft): PermitTypeInput {
  const priceCents = dollarsToCents(d.priceDollars);
  const minimumChargeCents = dollarsToCents(d.minimumChargeDollars || "0");
  const waitlistFeeCents = dollarsToCents(d.waitlistFeeDollars || "0");
  const capacityMode = effectiveCapacityMode(d);
  const capacityNum = Math.round(Number(d.capacity));
  const waitlistMode: WaitlistMode = d.waitlistEnabled ? d.waitlistMode : "none";
  const expirationIntervalMonths = intervalToMonths(d.expirationInterval, d.expirationIntervalUnit);
  const renewalGraceDays = Math.round(Number(d.renewalGraceDays || "0"));
  const trimmedSlug = d.slug.trim();
  return {
    name: d.name.trim(),
    slug: trimmedSlug || undefined, // blank → server derives from name
    description: d.description.trim(),
    standardConditions: d.standardConditions.trim(),
    priceCents,
    waitlistFeeCents,
    glCodeId: d.glCodeId ?? "",
    active: d.active,
    billingPeriod: d.billingPeriod as PermitTypeInput["billingPeriod"],
    spatialMode: d.spatialMode,
    // Moorings always collect a boat; the server forces this too.
    requiresVessel: d.requiresVessel || d.spatialMode === "mooring",
    pricingMode: d.pricingMode as PermitTypeInput["pricingMode"],
    minimumChargeCents: d.pricingMode === "per_foot" ? minimumChargeCents : 0,
    areaGeom: d.spatialMode === "area" ? d.areaGeom : undefined,
    capacityMode,
    capacity: capacityMode === "fixed" ? capacityNum : 0,
    waitlistMode,
    waitlistAutoOffer: waitlistMode !== "none" ? d.waitlistAutoOffer : false,
    expirationMode: d.expirationMode,
    expirationIntervalMonths: d.expirationMode === "interval" ? expirationIntervalMonths : 0,
    renewable: d.renewable,
    renewalGraceDays: d.renewable ? renewalGraceDays : 0,
    fields: d.fields.map((f) => ({
      label: f.label.trim(),
      type: f.type,
      requirement: f.requirement,
      config: f.config,
      options: f.type === "select" ? f.options.map((o) => o.trim()).filter(Boolean) : undefined,
      hmAssigned: f.hmAssigned,
    })),
    inventoryNodeIds: d.spatialMode === "inventory" ? d.inventoryNodeIds : undefined,
  };
}

export default function AdminPermitTypes() {
  const brand = useBrand();
  const { key: routeSlug, returnToList } = useListDetail("/console/permit-types", "slug");
  const nav = useNavigate();
  const [list, setList] = useState<PermitType[]>([]);
  const [view, setView] = useState<"active" | "archived">("active");
  const [archived, setArchived] = useState<PermitType[] | null>(null);
  const [restoreConflict, setRestoreConflict] = useState<RestoreConflict | null>(null);
  const [glCodes, setGlCodes] = useState<GLCode[]>([]);
  const glCodesRef = useRef<GLCode[]>([]);
  glCodesRef.current = glCodes;
  const [listLoaded, setListLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const openedSlugRef = useRef<string | null>(null);
  // The harbor, drawn under an area permit type's marker or zone.
  const { data: mapData } = useMapData();
  // Every inventory tree, loaded the first time an inventory type is open (null = not yet).
  const [trees, setTrees] = useState<InventoryTree[] | null>(null);
  const [treesFailed, setTreesFailed] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const flash = useFlash();
  const fe = useFormErrors();
  const [searchParams, setSearchParams] = useSearchParams();
  usePageTitle(draft?.name || "Permits");

  const setDraftBoth = useCallback((next: Draft | null) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const updateDraft = useCallback((updater: (d: Draft) => Draft): Draft | null => {
    const cur = draftRef.current;
    if (!cur) return null;
    const next = updater(cur);
    draftRef.current = next;
    setDraft(next);
    return next;
  }, []);

  const validateEditDraft = useCallback((): boolean => {
    const cur = draftRef.current;
    if (!cur?.id) return true;
    const errs = computePermitTypeErrors(cur, glCodesRef.current, {
      editMode: true,
      checkGlUsable: glCodesRef.current.length > 0,
    });
    fe.setErrors(errs);
    return Object.keys(errs).length === 0;
  }, [fe]);

  const saveEditDraft = useCallback(async () => {
    const cur = draftRef.current;
    if (!cur?.id) return { ok: true };
    const body = buildPermitTypeBody(cur);
    const res = await api.PUT("/admin/permit-types/{id}", {
      params: { path: { id: cur.id } },
      body,
    });
    if (!res.response.ok) {
      if (res.response.status === 409) {
        const msg = "That link is already taken — pick another.";
        fe.setFieldError("slug", msg);
        return { ok: false, error: msg };
      }
      const msg = serverMessage(res.error);
      if (res.response.status === 400) {
        const raw = serverField(res.error);
        const field = raw === "glCodeId" ? "glCode" : raw;
        if (field && msg) fe.setFieldError(field, msg);
        return { ok: false, error: msg ?? "Could not save changes." };
      }
      return { ok: false, error: msg ?? "Could not save changes." };
    }
    const saved = res.data as PermitType | undefined;
    if (saved) {
      setList((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      if (saved.slug && openedSlugRef.current && saved.slug !== openedSlugRef.current) {
        openedSlugRef.current = saved.slug;
        const qs = searchParams.toString();
        nav(`/console/permit-types/${saved.slug}${qs ? `?${qs}` : ""}`, { replace: true });
      }
    }
    return { ok: true };
  }, [fe, nav, searchParams]);

  const autosave = useAutosave({
    save: saveEditDraft,
    validate: validateEditDraft,
    enabled: !!draft?.id,
  });
  const { reset: resetAutosave } = autosave;

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/permit-types");
    setList(data ?? []);
    setListLoaded(true);
    const gl = await api.GET("/admin/gl-codes");
    const nextGl = gl.data ?? [];
    glCodesRef.current = nextGl;
    setGlCodes(nextGl);
  }, []);
  const loadArchived = useCallback(async () => {
    const { data, response } = await api.GET("/admin/permit-types", { params: { query: { archived: true } } });
    if (!response.ok) {
      flash.error("Couldn't load archived permit types.");
      setArchived([]);
      return;
    }
    setArchived(data ?? []);
  }, [flash]);
  // The combobox's inline create: find-or-create the registry entry, refresh the list.
  // The last code the find-or-create returned. GLCodeSelect calls onChange right after the
  // create, before the list state updates, so the list may still hold a stale inactive copy.
  const createdGL = useRef<GLCode | null>(null);
  const createGLCode = useCallback(async (code: string): Promise<GLCode | null> => {
    const { data, response } = await api.POST("/admin/gl-codes", { body: { code } });
    if (!response.ok || !data) {
      flash.error("Couldn't create that GL code.");
      return null;
    }
    createdGL.current = data;
    // The upsert can reactivate an existing entry, so replace it rather than keep the stale copy.
    const nextGl = glCodesRef.current.some((c) => c.id === data.id)
      ? glCodesRef.current.map((c) => (c.id === data.id ? data : c))
      : [...glCodesRef.current, data].sort((a, b) => a.code.localeCompare(b.code));
    glCodesRef.current = nextGl;
    setGlCodes(nextGl);
    return data;
  }, [flash]);

  useEffect(() => {
    void load();
  }, [load]);

  // Load every inventory tree once, when the builder first shows the inventory mode.
  const sellsFromInventory = draft?.spatialMode === "inventory";
  useEffect(() => {
    if (!sellsFromInventory || trees !== null) return;
    let cancelled = false;
    void (async () => {
      const { data: roots, response } = await api.GET("/admin/inventory");
      if (!response.ok || !roots) {
        if (!cancelled) setTreesFailed(true);
        return;
      }
      const loaded = await Promise.all(
        (roots as InventoryRoot[]).map((r) =>
          api.GET("/admin/inventory/{rootId}", { params: { path: { rootId: r.id } } }).then(({ data }) => data),
        ),
      );
      if (cancelled) return;
      if (loaded.some((t) => !t)) {
        setTreesFailed(true);
        return;
      }
      setTrees(loaded as InventoryTree[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [sellsFromInventory, trees]);

  // URL-driven selection: open the type named in /admin/permit-types/:slug.
  // No slug → the builder stays closed unless the user clicks "New". Close it only when the
  // URL changes to the list (useChangeTracker): this effect also runs when the list loads.
  const slugChange = useChangeTracker(routeSlug);
  useEffect(() => {
    let cancelled = false;
    const slugChanged = slugChange();
    if (!routeSlug) {
      if (slugChanged) {
        resetAutosave();
        fe.clearAll();
        openedSlugRef.current = null;
        setDraftBoth(null);
      }
      return;
    }
    // Already showing the requested type — do not overwrite in-progress edits or re-open on list updates.
    if (draftRef.current?.id && (!slugChanged || draftRef.current.slug === routeSlug || openedSlugRef.current === routeSlug)) {
      return;
    }
    if (!listLoaded) return;
    const found = list.find((p) => p.slug === routeSlug);
    if (found) {
      resetAutosave();
      fe.clearAll();
      openedSlugRef.current = found.slug;
      setDraftBoth(toDraft(found));
      return;
    }
    // Not in the loaded list — fetch by slug (covers stale lists / direct links).
    void api.GET("/admin/permit-types/by-slug/{slug}", { params: { path: { slug: routeSlug } } }).then(({ data, response }) => {
      if (cancelled) return;
      if (response.status === 200 && data) {
        resetAutosave();
        fe.clearAll();
        openedSlugRef.current = data.slug;
        setDraftBoth(toDraft(data));
      } else {
        flash.error("That permit type wasn't found.");
        resetAutosave();
        openedSlugRef.current = null;
        setDraftBoth(null);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSlug, listLoaded, list]);

  const upText = (updater: (d: Draft) => Draft, fieldKey?: string) => {
    const next = updateDraft(updater);
    if (!next) return;
    if (!next.id) {
      if (fieldKey) fe.clearField(fieldKey);
      return;
    }
    const errs = computePermitTypeErrors(next, glCodesRef.current, {
      editMode: true,
      checkGlUsable: glCodesRef.current.length > 0,
    });
    if (fieldKey && errs[fieldKey]) {
      fe.setFieldError(fieldKey, errs[fieldKey]);
      if (autosave.status === "saved" || autosave.status === "pending") autosave.reset();
      return;
    }
    if (fieldKey) fe.clearField(fieldKey);
    if (Object.keys(errs).length > 0) {
      if (autosave.status === "saved" || autosave.status === "pending") autosave.reset();
      return;
    }
    fe.clearAll();
    autosave.schedule();
  };

  const upDiscrete = (updater: (d: Draft) => Draft, opts?: { skipSave?: boolean }) => {
    const next = updateDraft(updater);
    if (!next?.id) return;
    if (opts?.skipSave) {
      if (autosave.status === "saved") autosave.reset();
      return;
    }
    void autosave.saveNow();
  };

  // A discrete control (select, checkbox, radio, picker, map): save at once in edit mode.
  const up = (patch: Partial<Draft>) => upDiscrete((d) => ({ ...d, ...patch }));
  // A text input: save after a pause in edit mode. The blur handler saves at once.
  const upT = (patch: Partial<Draft>, fieldKey?: string) => upText((d) => ({ ...d, ...patch }), fieldKey);
  const flushOnBlur = () => {
    if (draftRef.current?.id) void autosave.flush();
  };

  // The section of a saved permit: its settings, or the locations it sells. It is in the URL.
  const tab: "settings" | "locations" = searchParams.get("tab") === "locations" ? "locations" : "settings";
  const applyTab = (k: "settings" | "locations") =>
    setSearchParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (k === "locations") next.set("tab", "locations");
        else next.delete("tab");
        return next;
      },
      { replace: true },
    );
  const setTab = (k: "settings" | "locations") => {
    if (k === "locations" && tab === "settings" && draftRef.current?.id) {
      void autosave.flush().then((ok) => {
        if (ok) applyTab(k);
      });
      return;
    }
    applyTab(k);
  };

  // The Locations tab changed what the permit sells on the server. Read the permit again and
  // take only those fields, so the edits in Settings that are not saved yet stay.
  async function locationsChanged(id: string) {
    const { data } = await api.GET("/admin/permit-types");
    if (!data) return;
    setList(data);
    setTrees(null);
    const p = data.find((x) => x.id === id);
    if (p) {
      updateDraft((d) => ({
        ...d,
        spatialMode: p.spatialMode,
        capacityMode: p.capacityMode,
        capacity: (p.capacity > 0 ? p.capacity : 1).toString(),
        inventoryNodeIds: p.inventoryNodeIds ?? [],
        savedInventoryNodeIds: p.inventoryNodeIds ?? [],
      }));
    }
  }

  // Editing the name auto-fills the slug for a NEW, untouched draft; an existing
  // type's slug is stable (slugTouched starts true via toDraft).
  function setName(name: string) {
    upText((d) => {
      const next = { ...d, name };
      if (!d.id && !d.slugTouched) next.slug = slugify(name);
      return next;
    }, "name");
  }
  function setSlug(slug: string) {
    upText((d) => ({ ...d, slug, slugTouched: true }), "slug");
  }

  function addField() {
    if (!draftRef.current) return;
    fe.clearPrefix("field.");
    updateDraft((d) => ({
      ...d,
      fields: [...d.fields, { label: "", type: "text", requirement: "optional", options: [], hmAssigned: false }],
    }));
    // Do not save yet: the new row starts with an empty label.
    if (draftRef.current.id && (autosave.status === "saved" || autosave.status === "pending")) {
      autosave.reset();
    }
  }
  function updFieldDiscrete(i: number, patch: Partial<Field>) {
    upDiscrete((d) => ({ ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  }
  function updFieldText(i: number, patch: Partial<Field>, fieldKey?: string) {
    upText((d) => ({ ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }), fieldKey);
  }
  function removeField(i: number) {
    if (!draftRef.current) return;
    fe.clearPrefix("field.");
    upDiscrete((d) => ({ ...d, fields: d.fields.filter((_, j) => j !== i) }));
  }
  function moveField(i: number, dir: -1 | 1) {
    if (!draftRef.current) return;
    const j = i + dir;
    if (j < 0 || j >= draftRef.current.fields.length) return;
    fe.clearPrefix("field.");
    upDiscrete((d) => {
      const f = [...d.fields];
      [f[i], f[j]] = [f[j], f[i]];
      return { ...d, fields: f };
    });
  }

  async function createPermit(e: FormEvent) {
    e.preventDefault();
    const cur = draftRef.current;
    if (!cur || cur.id) return;
    fe.clearAll();

    const errs = computePermitTypeErrors(cur, glCodesRef.current, { editMode: false, checkGlUsable: true });
    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      // Scroll/focus the first errored input, in form order.
      const order = ["name", "slug", "standardConditions", "glCode", "priceDollars", "waitlistFeeDollars", "capacity", "expirationInterval", "renewalGraceDays"];
      cur.fields.forEach((_, i) => order.push(`field.${i}.label`, `field.${i}.options`));
      const firstKey = order.find((k) => k in errs);
      const idFor = (k: string) =>
        k.startsWith("field.") ? `pt-${k.replace(/\./g, "-")}` : `pt-${k}`;
      if (firstKey) {
        const el = document.getElementById(idFor(firstKey));
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    // Non-field validations (no single input to highlight) stay as flash errors in create mode.
    if (cur.spatialMode === "area" && !cur.areaGeom) {
      flash.error("Area mode needs a marker or zone on the map.");
      return;
    }
    const capacityMode = effectiveCapacityMode(cur);
    const waitlistMode: WaitlistMode = cur.waitlistEnabled ? cur.waitlistMode : "none";
    if (waitlistMode === "when_full" && capacityMode === "unlimited") {
      flash.error("Choose a fixed number, or sell places, to use 'only when full'.");
      return;
    }
    const body = buildPermitTypeBody(cur);
    await apiCall(
      () => api.POST("/admin/permit-types", { body }),
      {
        flash,
        // A new type saved inactive is not on sale. Say why when the GL code is the reason.
        success: !cur.active
          ? (glCodeUsable(glCodesRef.current.find((c) => c.id === cur.glCodeId))
            ? "Saved as inactive."
            : "Saved as inactive: choose a GL code to put it on sale.")
          : "Permit type saved.",
        onSuccess: () => {
          void load();
          setDraftBoth(null);
          returnToList();
        },
        onError: (status, data) => {
          if (status === 409) {
            fe.setFieldError("slug", "That link is already taken — pick another.");
            const el = document.getElementById("pt-slug");
            el?.scrollIntoView({ block: "center" });
            el?.focus();
            return true; // suppress the generic flash — shown as an inline slug error
          }
          if (status === 400) {
            const msg = serverMessage(data);
            const raw = serverField(data);
            // The server names the GL code input glCodeId; the form calls it glCode.
            const field = raw === "glCodeId" ? "glCode" : raw;
            if (field && msg) {
              fe.setFieldError(field, msg);
              const elId = field.startsWith("field.") ? `pt-${field.replace(/\./g, "-")}` : `pt-${field}`;
              const el = document.getElementById(elId);
              el?.scrollIntoView({ block: "center" });
              el?.focus();
              return true;
            }
            return false; // no field named — let the flash show the server's message
          }
          return false;
        },
      },
    );
  }

  async function doneEdit() {
    const ok = await autosave.flush();
    if (ok) {
      openedSlugRef.current = null;
      setDraftBoth(null);
      returnToList();
    }
  }

  async function del(id: string) {
    const { response } = await api.DELETE("/admin/permit-types/{id}", { params: { path: { id } } });
    if (response.status === 409) {
      flash.error("This type has permits or applications, so it can't be deleted. Uncheck “Active” and save to retire it instead.");
      return;
    }
    flash.success("Permit type deleted.");
    await load();
    if (view === "archived") await loadArchived();
    if (draft?.id === id) nav("/console/permit-types");
  }

  async function restorePermitType(p: PermitType) {
    const { data, error, response } = await api.POST("/admin/permit-types/{id}/restore", { params: { path: { id: p.id } } });
    if (response.ok && data) {
      flash.success(`${data.name} restored.`);
      await Promise.all([load(), loadArchived()]);
      return;
    }
    const msg = serverMessage(error) ?? "Couldn't restore that permit type.";
    if (response.status === 400 && serverField(error) === "slug") {
      setRestoreConflict({ id: p.id, currentValue: p.slug, message: msg });
      return;
    }
    flash.error(msg);
  }

  async function restorePermitTypeWithSlug(id: string, newSlug: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const { data, error, response } = await api.POST("/admin/permit-types/{id}/restore", {
      params: { path: { id } },
      body: { slug: newSlug },
    });
    if (response.ok && data) {
      flash.success(`${data.name} restored.`);
      await Promise.all([load(), loadArchived()]);
      return { ok: true };
    }
    return { ok: false, message: serverMessage(error) ?? "Couldn't restore that permit type." };
  }

  return (
    <PageShell
      title="Permits"
      subtitle="Define what your municipality issues and charges for — moorings, kayak racks, dock slips, fees — with pricing, frequency, custom fields, and the locations it sells."
      maxWidth={draft?.id && tab === "locations" ? "max-w-6xl" : "max-w-3xl"}
    >
        {!draft && (
          <>
            <PermitsTabs value="permits" brand={brand} />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <Tabs
                label="Permit type view"
                brand={brand}
                value={view}
                onChange={(k) => {
                  setView(k);
                  if (k === "archived") void loadArchived();
                }}
                tabs={[
                  { key: "active", label: "Active" },
                  { key: "archived", label: "Archived" },
                ]}
              />
              {view === "active" && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() => {
                      resetAutosave();
                      fe.clearAll();
                      openedSlugRef.current = null;
                      setImportOpen(false);
                      setDraftBoth(blankDraft());
                    }}
                  >
                    New permit
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setImportOpen((open) => !open)}
                  >
                    {importOpen ? "Hide fee sheet import" : "Import fee sheet"}
                  </Button>
                </div>
              )}
            </div>
            {view === "archived" ? (
              archived === null ? (
                <p className="text-sm text-slate-400">Loading…</p>
              ) : archived.length === 0 ? (
                <p className="rounded-xl border bg-white px-4 py-3 text-sm text-slate-400">No archived permit types.</p>
              ) : (
                <ul className="divide-y rounded-xl border bg-white" aria-label="Archived permit types">
                  {archived.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800">
                          {p.name} <span className="text-slate-500">· {money(p.priceCents)} / {periodLabel(p.billingPeriod)}</span>
                        </div>
                        <div className="text-xs text-slate-400">
                          Link: {p.slug} · GL {p.glCode} · Removed {formatMoment(p.removedAt)}
                        </div>
                      </div>
                      <Button type="button" variant="secondary" size="sm" onClick={() => void restorePermitType(p)}>
                        Restore
                      </Button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <>
                {importOpen && (
                  <FeeSheetImportPanel
                    glCodes={glCodes}
                    onCreateGLCode={createGLCode}
                    onImported={load}
                    onClose={() => setImportOpen(false)}
                  />
                )}
                <ul className="divide-y rounded-xl border bg-white">
                  {list.map((p) => (
                    <RowLink
                      key={p.id}
                      to={`/console/permit-types/${p.slug}`}
                      actions={
                        p.spatialMode === "mooring" ? null : (
                          <button onClick={() => void del(p.id)} className="text-sm text-red-600 hover:underline">delete</button>
                        )
                      }
                    >
                      <div>
                        <div className="font-medium text-slate-800">
                          {p.name} <span className="text-slate-500">· {money(p.priceCents)} / {periodLabel(p.billingPeriod)}</span>
                          {!p.active && <span className="ml-2 rounded-sm bg-slate-200 px-2 py-0.5 text-xs text-slate-500">inactive</span>}
                          {/* Only once the registry has loaded, so the badge never flickers. */}
                          {p.active && glCodes.some((c) => c.id === p.glCodeId) && !glCodeUsable(glCodes.find((c) => c.id === p.glCodeId)) && (
                            <span className="ml-2 rounded-sm bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Needs a GL code</span>
                          )}
                          {p.spatialMode === "mooring" && (
                            <span className="ml-2 rounded-sm bg-sky-100 px-2 py-0.5 text-xs text-sky-700">Built-in · placed on the harbor map</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400">
                          GL {p.glCode} · {p.fields.length} field{p.fields.length === 1 ? "" : "s"}
                          {p.spatialMode === "inventory"
                            ? ` · sells ${p.inventoryNodeIds.length} location${p.inventoryNodeIds.length === 1 ? "" : "s"}`
                            : p.spatialMode === "area" ? " · mapped area" : ""}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          <span className="font-medium text-slate-600">
                            {p.capacityTotal == null ? `${p.sold} sold` : `${p.sold} of ${p.capacityTotal} sold`}
                          </span>
                          {p.waitlistCount > 0 && <span className="font-medium text-slate-600"> · {p.waitlistCount} waiting</span>}
                          <span className="text-slate-400"> · {waitlistLabel(p.waitlistMode)}</span>
                        </div>
                      </div>
                    </RowLink>
                  ))}
                  {list.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No permits yet. Create one above.</li>}
                </ul>
              </>
            )}
          </>
        )}

        {draft && (
          <div className="text-sm mb-3">
            <Link to="/console/permit-types" className="hover:underline" style={{ color: brand }}>Permits</Link>
            <span className="text-slate-400"> / </span>
            <span className="text-slate-500">{draft.name || "New permit"}</span>
          </div>
        )}
        {draft?.id && (
          <div className="mb-4">
            <Tabs
              label="Permit sections"
              brand={brand}
              value={tab}
              onChange={setTab}
              tabs={[
                { key: "settings", label: "Settings" },
                { key: "locations", label: "Locations", count: draft.spatialMode === "inventory" ? draft.savedInventoryNodeIds.length : undefined },
              ]}
            />
          </div>
        )}
        {draft?.id && tab === "locations" && (
          <PermitLocations permit={{ id: draft.id, name: draft.name, spatialMode: draft.spatialMode }} brand={brand} onChanged={() => void locationsChanged(draft.id as string)} />
        )}

        {draft && !(draft.id && tab === "locations") && (
          <form
            onSubmit={(e) => {
              if (draft.id) {
                e.preventDefault();
                void autosave.flush();
                return;
              }
              void createPermit(e);
            }}
            className="rounded-xl border bg-white p-5 space-y-5"
          >
            <h2 className="font-semibold text-slate-700">{draft.id ? "Edit permit" : "New permit"}</h2>
            {!draft.id && <p className="text-sm text-slate-500">Save the permit first. Then add its locations on the Locations tab.</p>}

            {/* identity + money */}
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <TextField
                  label="Name"
                  id="pt-name"
                  required
                  value={draft.name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={flushOnBlur}
                  placeholder="Kayak rack"
                  error={fe.errors.name}
                />
              </div>
              <label className="block col-span-2">
                <span className="block text-sm text-slate-600 mb-1">Link / slug</span>
                <input
                  id="pt-slug"
                  className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.slug)}`}
                  value={draft.slug}
                  onChange={(e) => setSlug(e.target.value)}
                  onBlur={flushOnBlur}
                  placeholder="kayak-rack"
                />
                {fe.errors.slug ? (
                  <FieldError msg={fe.errors.slug} />
                ) : (
                  <span className="block text-xs text-slate-400 mt-1">
                    Shareable apply link: <code>/apply/{draft.slug.trim() || "…"}</code>
                  </span>
                )}
              </label>
              <TextField
                label={draft.pricingMode === "per_foot" ? "Rate (USD per foot)" : "Price (USD)"}
                id="pt-priceDollars"
                required
                type="number"
                min="0"
                step="0.01"
                value={draft.priceDollars}
                onChange={(e) => upT({ priceDollars: e.target.value }, "priceDollars")}
                onBlur={flushOnBlur}
                placeholder="120.00"
                error={fe.errors.priceDollars}
              />
              <label className="block">
                <span className="block text-sm text-slate-600 mb-1">Billing frequency</span>
                <select className="w-full rounded-lg border border-slate-300 px-3 py-2" value={draft.billingPeriod} onChange={(e) => up({ billingPeriod: e.target.value })}>
                  {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>

              {/* Vessel + pricing. A mooring type always collects a boat, so the checkbox
                  is locked on for it. Per-foot pricing needs a boat to measure, so
                  turning the vessel requirement off also drops back to flat pricing —
                  the server rejects the incoherent pairing, and the form shouldn't be
                  able to compose it in the first place. */}
              <div className="rounded-lg border border-slate-200 p-3 space-y-3">
                <label className="flex items-start gap-2">
                  <input
                    id="pt-requiresVessel"
                    type="checkbox"
                    className="mt-1"
                    checked={draft.requiresVessel || draft.spatialMode === "mooring"}
                    disabled={draft.spatialMode === "mooring"}
                    onChange={(e) => up(e.target.checked
                      ? { requiresVessel: true }
                      : { requiresVessel: false, pricingMode: "flat" })}
                  />
                  <span className="text-sm">
                    <span className="font-medium text-slate-700">Requires a vessel</span>
                    <span className="block text-xs text-slate-500">
                      The applicant names a boat (kayak rack, dry storage, dock space, dinghy dock).
                      {draft.spatialMode === "mooring" && " Always on for moorings."}
                    </span>
                  </span>
                </label>

                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">How it's priced</span>
                  <select
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-50 disabled:text-slate-400"
                    value={draft.pricingMode}
                    disabled={!(draft.requiresVessel || draft.spatialMode === "mooring")}
                    onChange={(e) => up({ pricingMode: e.target.value })}
                  >
                    <option value="flat">Flat fee</option>
                    <option value="per_foot">Per foot of boat length</option>
                  </select>
                  {!(draft.requiresVessel || draft.spatialMode === "mooring") && (
                    <span className="block text-xs text-slate-400 mt-1">
                      Per-foot pricing needs a boat to measure — turn on “Requires a vessel” first.
                    </span>
                  )}
                </label>

                {draft.pricingMode === "per_foot" && (
                  <TextField
                    label="Minimum charge (USD)"
                    id="pt-minimumCharge"
                    type="number"
                    min="0"
                    step="0.01"
                    value={draft.minimumChargeDollars}
                    onChange={(e) => upT({ minimumChargeDollars: e.target.value }, "minimumChargeDollars")}
                    onBlur={flushOnBlur}
                    placeholder="0.00"
                    error={fe.errors.minimumChargeDollars}
                  />
                )}
              </div>
              <label className="block">
                <span className="block text-sm text-slate-600 mb-1">GL code *</span>
                <GLCodeSelect
                  key={draft.id ?? "new"}
                  id="pt-glCode"
                  codes={glCodes}
                  value={draft.glCodeId}
                  onChange={(id, code) => {
                    fe.clearField("glCode");
                    // Prefer the code the find-or-create just returned (it may have reactivated a
                    // stale inactive entry); otherwise read it from the registry.
                    const entry = (createdGL.current?.id === id ? createdGL.current : null)
                      ?? glCodes.find((c) => c.id === id) ?? (id ? { code, active: true } : null);
                    const turnOn = draft.id === null && !draft.activeTouched && glCodeUsable(entry);
                    up(turnOn ? { glCodeId: id, active: true } : { glCodeId: id });
                  }}
                  onCreate={createGLCode}
                  error={fe.errors.glCode}
                />
                <FieldError msg={fe.errors.glCode} />
              </label>
              {(() => {
                // Every active product or service needs a real GL code (the town's rule).
                // Active can always be turned OFF; it can be turned ON only with a usable code.
                const glOk = glCodeUsable(glCodes.find((c) => c.id === draft.glCodeId));
                return (
                  <div className="flex flex-col justify-end pb-2">
                    <label className="flex items-center gap-2 text-sm text-slate-600">
                      <input
                        type="checkbox"
                        checked={draft.active}
                        disabled={!glOk && !draft.active}
                        aria-describedby={glOk ? undefined : "pt-active-hint"}
                        onChange={(e) => up({ active: e.target.checked, activeTouched: true })}
                      /> Active
                    </label>
                    {!glOk && (
                      <span id="pt-active-hint" className="text-xs text-slate-500">Choose a GL code first.</span>
                    )}
                  </div>
                );
              })()}
              <div className="col-span-2">
                <TextField
                  label="Description (optional)"
                  value={draft.description}
                  onChange={(e) => upT({ description: e.target.value })}
                  onBlur={flushOnBlur}
                />
              </div>
              <div className="col-span-2">
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">Standard conditions (optional)</span>
                  <textarea
                    id="pt-standardConditions"
                    rows={4}
                    className={`w-full rounded-lg border px-3 py-2 text-sm outline-hidden focus:ring-2 focus:ring-slate-400 ${fieldBorder(fe.errors.standardConditions)}`}
                    value={draft.standardConditions}
                    onChange={(e) => upT({ standardConditions: e.target.value }, "standardConditions")}
                    onBlur={flushOnBlur}
                    placeholder="Rules and terms that apply to every permit of this type"
                  />
                  <FieldError msg={fe.errors.standardConditions} />
                  <span className="block text-xs text-slate-500 mt-1">
                    Shown to applicants and saved on each granted permit. Later edits do not change existing permits.
                  </span>
                </label>
              </div>
            </div>

            {/* custom fields */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-medium text-slate-700">Information to collect</span>
                <button type="button" onClick={addField} className="text-sm hover:underline" style={{ color: brand }}>+ add field</button>
              </div>
              <div className="space-y-2">
                {draft.fields.map((f, i) => (
                  <div key={i} className="rounded-lg border border-slate-200 p-2 space-y-2">
                    <div className="flex gap-2 items-center">
                      <input id={`pt-field-${i}-label`} className={`flex-1 min-w-0 rounded-sm border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.label`])}`} placeholder="Field label (e.g. Slip number)" value={f.label} onChange={(e) => updFieldText(i, { label: e.target.value }, `field.${i}.label`)} onBlur={flushOnBlur} />
                      <select aria-label="Field type" className="rounded-sm border border-slate-300 px-2 py-1 text-sm" value={f.type} onChange={(e) => updFieldDiscrete(i, { type: e.target.value as FieldType })}>
                        {FIELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                      <select aria-label="Required" className="rounded-sm border border-slate-300 px-2 py-1 text-xs" value={f.requirement} onChange={(e) => updFieldDiscrete(i, { requirement: e.target.value as Requirement })}>{REQUIREMENT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                      <button type="button" onClick={() => moveField(i, -1)} className="text-slate-400 hover:text-slate-600 px-1">↑</button>
                      <button type="button" onClick={() => moveField(i, 1)} className="text-slate-400 hover:text-slate-600 px-1">↓</button>
                      <button type="button" onClick={() => removeField(i)} className="text-red-600 text-xs hover:underline">remove</button>
                    </div>
                    <FieldError msg={fe.errors[`field.${i}.label`]} />
                    <label className="flex items-center gap-1 text-xs text-slate-600">
                      <input type="checkbox" checked={f.hmAssigned} onChange={(e) => updFieldDiscrete(i, { hmAssigned: e.target.checked })} /> Assigned by harbormaster
                    </label>
                    {f.hmAssigned && <p className="text-xs text-slate-400">The harbormaster fills this when granting; applicants don't.</p>}
                    {f.type === "select" && (
                      <>
                        <input id={`pt-field-${i}-options`} className={`w-full rounded-sm border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.options`])}`} placeholder="Options, comma-separated (e.g. Small, Medium, Large)" value={f.options.join(", ")} onChange={(e) => updFieldText(i, { options: e.target.value.split(",").map((o) => o.replace(/^\s+/, "")) }, `field.${i}.options`)} onBlur={flushOnBlur} />
                        <FieldError msg={fe.errors[`field.${i}.options`]} />
                      </>
                    )}
                    {f.type === "document" && (
                      <DocumentConfigEditor
                        config={f.config as DocumentConfig}
                        onChange={(c) => updFieldDiscrete(i, { config: c })}
                        onTextChange={(c) => updFieldText(i, { config: c })}
                        onBlur={flushOnBlur}
                      />
                    )}
                  </div>
                ))}
                {draft.fields.length === 0 && <p className="text-xs text-slate-400">No custom fields. Add one to capture info like a slip number or vessel details.</p>}
              </div>
            </div>

            {/* capacity & waitlist */}
            <div className="border-t pt-4">
              <span className="font-medium text-slate-700 block mb-2">Capacity &amp; waitlist</span>

              <span className="block text-sm text-slate-600 mb-1">Capacity</span>
              {draft.spatialMode === "inventory" ? (
                <p className="text-sm text-slate-600 mb-2" data-testid="capacity-from-places">
                  The locations set the quantity. Each spot or shared location says how many permits it holds: 1, a number, or no limit.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5 text-sm mb-2">
                  <label className="flex items-center gap-2">
                    <input type="radio" name="capacityMode" checked={draft.capacityMode === "unlimited"} onChange={() => up({ capacityMode: "unlimited" })} />
                    Unlimited
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="capacityMode" checked={draft.capacityMode === "fixed"} onChange={() => up({ capacityMode: "fixed" })} />
                    Fixed number
                    {draft.capacityMode === "fixed" && (
                      <input id="pt-capacity" type="number" min="1" step="1" className={`w-24 rounded-lg border px-2 py-1 ${fieldBorder(fe.errors.capacity)}`} value={draft.capacity} onChange={(e) => upT({ capacity: e.target.value }, "capacity")} onBlur={flushOnBlur} />
                    )}
                  </label>
                  <FieldError msg={fe.errors.capacity} />
                </div>
              )}

              <label className="flex items-center gap-2 text-sm text-slate-600 mb-2">
                <input type="checkbox" checked={draft.waitlistEnabled} onChange={(e) => up({ waitlistEnabled: e.target.checked })} />
                Allow a waitlist for this permit type
              </label>

              {draft.waitlistEnabled && (
                <div className="rounded-lg border border-slate-200 p-3 space-y-3">
                  <div>
                    <span className="block text-sm text-slate-600 mb-1">Start the waitlist</span>
                    <div className="flex gap-4 text-sm">
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistMode" checked={draft.waitlistMode === "always"} onChange={() => up({ waitlistMode: "always" })} />
                        Immediately
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistMode" checked={draft.waitlistMode === "when_full"} onChange={() => up({ waitlistMode: "when_full" })} />
                        Only when full
                      </label>
                    </div>
                    {draft.waitlistMode === "when_full" && draft.capacityMode === "unlimited" && draft.spatialMode !== "inventory" && (
                      <span className="block text-xs text-amber-700 mt-1">Choose a fixed number, or sell places, to use "only when full".</span>
                    )}
                  </div>

                  <label className="block">
                    <span className="block text-sm text-slate-600 mb-1">Waitlist fee (USD)</span>
                    <input id="pt-waitlistFeeDollars" type="number" min="0" step="0.01" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.waitlistFeeDollars)}`} value={draft.waitlistFeeDollars} onChange={(e) => upT({ waitlistFeeDollars: e.target.value }, "waitlistFeeDollars")} onBlur={flushOnBlur} placeholder="0.00" />
                    <FieldError msg={fe.errors.waitlistFeeDollars} />
                    <span className="block text-xs text-slate-400 mt-1">Charged when someone joins this type's waitlist (0 = none).</span>
                  </label>

                  <div>
                    <span className="block text-sm text-slate-600 mb-1">When a spot frees up</span>
                    <div className="flex gap-4 text-sm">
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistAutoOffer" checked={!draft.waitlistAutoOffer} onChange={() => up({ waitlistAutoOffer: false })} />
                        I'll offer it manually
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistAutoOffer" checked={draft.waitlistAutoOffer} onChange={() => up({ waitlistAutoOffer: true })} />
                        Offer automatically
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* expiration & renewal */}
            <div className="border-t pt-4">
              <span className="font-medium text-slate-700 block mb-2">Expiration &amp; renewal</span>
              <label className="block mb-3">
                <span className="block text-sm text-slate-600 mb-1">Expires</span>
                <select
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  value={draft.expirationMode}
                  onChange={(e) => up({ expirationMode: e.target.value as ExpirationMode })}
                >
                  <option value="billing_period">When the billing period ends</option>
                  <option value="none">Never</option>
                  <option value="interval">Every N…</option>
                  <option value="calendar_year_end">End of calendar year</option>
                </select>
              </label>

              {draft.expirationMode === "interval" && (
                <label className="flex items-center gap-2 text-sm text-slate-600 mb-3">
                  <span>Expires every</span>
                  <input
                    id="pt-expirationInterval"
                    type="number"
                    min="1"
                    step="1"
                    className={`w-20 rounded-lg border px-2 py-1 ${fieldBorder(fe.errors.expirationInterval)}`}
                    value={draft.expirationInterval}
                    onChange={(e) => upT({ expirationInterval: e.target.value }, "expirationInterval")}
                    onBlur={flushOnBlur}
                  />
                  <select
                    className="rounded-lg border border-slate-300 px-2 py-1"
                    value={draft.expirationIntervalUnit}
                    onChange={(e) => up({ expirationIntervalUnit: e.target.value as IntervalUnit })}
                  >
                    <option value="months">months</option>
                    <option value="years">years</option>
                  </select>
                  <FieldError msg={fe.errors.expirationInterval} />
                </label>
              )}

              <label className="flex items-center gap-2 text-sm text-slate-600 mb-2">
                <input type="checkbox" checked={draft.renewable} onChange={(e) => up({ renewable: e.target.checked })} />
                Permits of this type can be renewed
              </label>

              {draft.renewable && (
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Renewal grace period (days)</span>
                  <input
                    id="pt-renewalGraceDays"
                    type="number"
                    min="0"
                    step="1"
                    className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.renewalGraceDays)}`}
                    value={draft.renewalGraceDays}
                    onChange={(e) => upT({ renewalGraceDays: e.target.value }, "renewalGraceDays")}
                    onBlur={flushOnBlur}
                    placeholder="0"
                  />
                  <FieldError msg={fe.errors.renewalGraceDays} />
                  <span className="block text-xs text-slate-400 mt-1">Days after expiry a holder may still renew before losing the spot.</span>
                </label>
              )}
            </div>

            {/* spatial */}
            <div className="border-t pt-4">
              <span className="font-medium text-slate-700 block mb-2">Where it applies</span>
              {draft.spatialMode === "mooring" ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
                  Built-in mooring permit — moorings are placed on the harbor map (Manage harbor → moorings).
                  The location mode can't be changed.
                </p>
              ) : (
              <>
              <div className="flex flex-wrap gap-4 text-sm mb-3">
                {SPATIAL_OPTIONS.map(([m, label]) => (
                  <label key={m} className="flex items-center gap-1">
                    <input
                      type="radio"
                      name="spatialMode"
                      checked={draft.spatialMode === m}
                      onChange={() => {
                        fe.clearField("inventoryNodeIds");
                        // Inventory starts at "one per place"; leaving it drops that capacity.
                        const capacityMode: CapacityMode =
                          m === "inventory"
                            ? draft.capacityMode === "unlimited" ? "inventory" : draft.capacityMode
                            : draft.capacityMode === "inventory" ? "unlimited" : draft.capacityMode;
                        up({ spatialMode: m, areaGeom: null, capacityMode });
                      }}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {draft.spatialMode === "inventory" && (
                trees ? (
                  <>
                    <InventoryTreePicker
                      id="pt-inventoryNodeIds"
                      trees={trees}
                      selected={draft.inventoryNodeIds}
                      savedIds={draft.savedInventoryNodeIds}
                      error={fe.errors.inventoryNodeIds}
                      onChange={(ids) => { fe.clearField("inventoryNodeIds"); up({ inventoryNodeIds: ids }); }}
                    />
                    <FieldError msg={fe.errors.inventoryNodeIds} />
                  </>
                ) : treesFailed ? (
                  <p className="text-sm text-red-600">Couldn't load the locations. Reload the page to try again.</p>
                ) : (
                  <p className="text-sm text-slate-500">Loading the locations…</p>
                )
              )}
              {draft.spatialMode === "area" && (
                <PermitMapEditor
                  key={`${draft.spatialMode}:${draft.id ?? "new"}`}
                  data={mapData}
                  brand={brand}
                  initialArea={draft.areaGeom}
                  onAreaChange={(geom) => { fe.clearField("areaGeom"); up({ areaGeom: geom }); }}
                />
              )}
              {draft.spatialMode === "area" && <FieldError msg={fe.errors.areaGeom} />}
              </>
              )}
            </div>

            {draft.id ? (
              <div className="flex items-center gap-3 pt-2 border-t">
                <Button type="button" onClick={() => void doneEdit()}>
                  Done
                </Button>
                <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
              </div>
            ) : (
              <div className="flex gap-2 pt-2 border-t">
                <Button type="submit">Create permit</Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    // A new permit opened from the list is on the list URL already, so the URL
                    // does not change: close the form here.
                    fe.clearAll();
                    if (!routeSlug) setDraftBoth(null);
                    nav("/console/permit-types");
                  }}
                >
                  Cancel
                </Button>
              </div>
            )}
          </form>
        )}
      {restoreConflict && (
        <RestoreConflictDialog
          itemType="permit type"
          fieldLabel="Link / slug"
          conflict={restoreConflict}
          onRestore={restorePermitTypeWithSlug}
          onClose={() => setRestoreConflict(null)}
        />
      )}
    </PageShell>
  );
}
