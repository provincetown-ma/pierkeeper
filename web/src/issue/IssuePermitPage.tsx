import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { money } from "../lib/format";
import { requiredAtSubmit } from "../lib/fieldRequirement";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { DynamicField, type FieldKind } from "../ui/DynamicField";
import { PlacePicker, type Place } from "../map/PlacePicker";
import type { MapData } from "../map/useMapData";
import { geo, type Point } from "../lib/geojson";

type AdminUser = components["schemas"]["AdminUser"];
type ApplyType = components["schemas"]["ApplyPermitType"];
type Field = components["schemas"]["PermitField"];
type Vessel = components["schemas"]["Vessel"];
type IssueRequest = components["schemas"]["IssueRequest"];
type IssueResult = components["schemas"]["IssueResult"];
type Payment = IssueRequest["payment"];
type Method = NonNullable<IssueRequest["method"]>;
type Feature = { geometry?: { type?: string; coordinates?: number[] } | null; properties?: Record<string, unknown> };

// IssuePermitPage is the harbormaster's in-person sign-up: someone walks into the office, and the
// harbormaster goes from "who are you" to an issued, paid permit on ONE page — customer, permit,
// payment, one button. It is the only way an admin issues a permit for someone (it replaced the
// harbor editor's bare "Owner" picker, which set an owner with no permit, invoice or record).
// Everything is one POST /admin/permits/issue, so the result is the same record as any permit.
export default function IssuePermitPage() {
  usePageTitle("Issue a permit");
  const brand = useBrand();
  const flash = useFlash();
  const [params] = useSearchParams();

  // Reference data.
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [types, setTypes] = useState<ApplyType[]>([]);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const [moorings, setMoorings] = useState<Place[]>([]);
  const [vesselTypes, setVesselTypes] = useState<string[]>([]);

  // 1. Customer: an existing one, or a new one.
  const [customer, setCustomer] = useState<AdminUser | null>(null);
  const [search, setSearch] = useState("");
  const [isNew, setIsNew] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [customerVessels, setCustomerVessels] = useState<Vessel[]>([]);

  // 2. Permit.
  const [typeId, setTypeId] = useState("");
  const [spotId, setSpotId] = useState("");
  const [mooringId, setMooringId] = useState(params.get("mooring") ?? "");
  // A mooring permit takes an existing mooring, or a NEW one placed on the map.
  const [mooringMode, setMooringMode] = useState<"existing" | "new">("existing");
  const [newPoint, setNewPoint] = useState<{ lng: number; lat: number } | null>(null);
  const [placement, setPlacement] = useState<{ valid: boolean; reasons: string[] } | null>(null);
  const [vesselId, setVesselId] = useState(""); // "" = enter a boat below
  const [vesselName, setVesselName] = useState("");
  const [vesselType, setVesselType] = useState("");
  const [vesselLoa, setVesselLoa] = useState("");
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [hmAnswers, setHmAnswers] = useState<Record<string, unknown>>({});
  const [permitNumber, setPermitNumber] = useState("");
  const numberTouched = useRef(false);

  // 3. Payment.
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [payment, setPayment] = useState<Payment>("paid");
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");

  const [busy, setBusy] = useState(false);
  const [errorField, setErrorField] = useState<string | null>(null);
  const [result, setResult] = useState<{ res: IssueResult; who: string; type: string } | null>(null);

  useEffect(() => {
    void Promise.all([
      api.GET("/admin/users", { params: { query: { role: "all" } } }),
      api.GET("/apply/permit-types"),
      api.GET("/map"),
      api.GET("/vessel-types"),
    ]).then(([u, t, m, vt]) => {
      const list = u.data ?? [];
      setUsers(list);
      setTypes(t.data ?? []);
      if (m.data) setMapData(m.data as MapData);
      const fc = (m.data?.moorings ?? { features: [] }) as { features?: Feature[] };
      setMoorings(
        (fc.features ?? [])
          .filter((f) => f.geometry?.type === "Point" && f.geometry.coordinates?.length)
          .map((f) => {
            const p = f.properties ?? {};
            return {
              id: String(p.id),
              label: String(p.label || "Mooring"),
              lng: f.geometry!.coordinates![0],
              lat: f.geometry!.coordinates![1],
              available: p.status === "available" || String(p.id) === params.get("mooring"),
            };
          }),
      );
      setVesselTypes((vt.data ?? []).map((v) => v.name));
      // Opened from a person's page: that customer is already chosen.
      const pre = params.get("customer");
      if (pre) setCustomer(list.find((x) => x.id === pre) ?? null);
      // Opened from a mooring in the harbor editor: the mooring type is already chosen.
      if (params.get("mooring")) {
        const mt = (t.data ?? []).find((x) => x.spatialMode === "mooring");
        if (mt) setTypeId(mt.id);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A chosen customer's boats (the ones already used here), picked by default.
  useEffect(() => {
    setCustomerVessels([]);
    setVesselId("");
    if (!customer) return;
    void api.GET("/admin/users/{id}/vessels", { params: { path: { id: customer.id } } }).then(({ data }) => {
      const vs = data ?? [];
      setCustomerVessels(vs);
      if (vs.length > 0) setVesselId(vs[0].id);
    });
  }, [customer]);

  const type = types.find((t) => t.id === typeId);
  const needsVessel = !!type && (type.requiresVessel || type.spatialMode === "mooring");
  const chosenVessel = customerVessels.find((v) => v.id === vesselId);
  const loaFt = chosenVessel?.lengthFt ?? (vesselLoa ? Number(vesselLoa) : undefined);
  const applicantFields = (type?.fields ?? []).filter((f) => !f.hmAssigned);
  const availableMoorings = moorings.filter((m) => m.available);
  // A spots type's spots as places on the map (only the free ones are listed by the server).
  const spotPlaces: Place[] = (type?.spots ?? []).flatMap((sp) => {
    const g = sp.geom as { type?: string; coordinates?: number[] } | undefined;
    return g?.type === "Point" && g.coordinates?.length && sp.id
      ? [{ id: sp.id, label: sp.label, lng: g.coordinates[0], lat: g.coordinates[1], available: true }]
      : [];
  });
  // The new mooring's swing circle: the boat's length plus the harbor's allowance (a preview;
  // the server sizes and checks it for real).
  const radiusM = loaFt ? loaFt * 0.3048 + (mapData?.settings.mooringSwingAllowanceM ?? 5) : null;

  async function placeNew(lng: number, lat: number) {
    setNewPoint({ lng, lat });
    setPlacement(null);
    const point: Point = { type: "Point", coordinates: [lng, lat] };
    const { data } = await api.POST("/moorings/validate", { body: { point: geo(point) } });
    if (data) setPlacement({ valid: data.valid, reasons: data.reasons ?? [] });
  }
  const hmFields = (type?.fields ?? []).filter((f) => f.hmAssigned);

  // The fee (the grant's own pricing rule) and the next permit number, whenever they can change.
  useEffect(() => {
    setFeeCents(null);
    if (!typeId) return;
    const query: { permitTypeId: string; loaFt?: number } = { permitTypeId: typeId };
    if (loaFt && loaFt > 0) query.loaFt = loaFt;
    void api.GET("/admin/permits/issue/quote", { params: { query } }).then(({ data }) => {
      if (!data) return;
      setFeeCents(data.feeCents);
      if (!numberTouched.current) setPermitNumber(data.suggestedPermitNumber);
    });
  }, [typeId, loaFt]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return users.filter((u) => `${u.displayName ?? ""} ${u.email}`.toLowerCase().includes(q)).slice(0, 6);
  }, [search, users]);
  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(search.trim());

  function startNew(prefill = "") {
    setCustomer(null);
    setIsNew(true);
    if (looksLikeEmail || prefill) setEmail(prefill || search.trim());
    setSearch("");
  }

  function reset(keepCustomer: boolean) {
    // "Another permit for …" keeps the customer, even one created a moment ago.
    if (keepCustomer && result && !customer) {
      setCustomer({ id: result.res.customerUserId, email: email.trim(), displayName: name.trim() || null, role: "user", status: "active", emailVerified: false } as AdminUser);
      setIsNew(false);
    }
    setResult(null);
    if (!keepCustomer) {
      setCustomer(null);
      setIsNew(false);
      setEmail("");
      setName("");
      setPhone("");
    }
    setSpotId("");
    setMooringId("");
    setAnswers({});
    setHmAnswers({});
    setReference("");
    numberTouched.current = false;
    setPermitNumber("");
    // Re-quote for the next number.
    const t = typeId;
    setTypeId("");
    setTimeout(() => setTypeId(t), 0);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setErrorField(null);
    const body: IssueRequest = {
      permitTypeId: typeId,
      permitNumber: permitNumber.trim(),
      payment: feeCents === 0 ? "invoice" : payment,
      fieldValues: answers,
      hmFieldValues: hmAnswers,
    };
    if (customer) body.customerUserId = customer.id;
    else {
      body.email = email.trim();
      if (name.trim()) body.name = name.trim();
      if (phone.trim()) body.phone = phone.trim();
    }
    if (type?.spatialMode === "spots" && spotId) body.permitSpotId = spotId;
    if (type?.spatialMode === "mooring") {
      if (mooringMode === "existing" && mooringId) body.mooringId = mooringId;
      if (mooringMode === "new" && newPoint) body.point = geo({ type: "Point", coordinates: [newPoint.lng, newPoint.lat] });
    }
    if (needsVessel) {
      if (chosenVessel) body.vesselId = chosenVessel.id;
      else {
        body.vesselName = vesselName.trim();
        body.vesselType = vesselType.trim();
        if (vesselLoa) body.vesselLoaFt = Number(vesselLoa);
      }
    }
    if (body.payment === "paid") {
      body.method = method;
      if (reference.trim()) body.reference = reference.trim();
    }
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/permits/issue", { body });
    setBusy(false);
    if (!response.ok || !data) {
      setErrorField(serverField(error) ?? null);
      flash.error(serverMessage(error) ?? "Couldn't issue the permit. Please try again.");
      return;
    }
    const who = customer ? customer.displayName || customer.email : name.trim() || email.trim();
    setResult({ res: data, who, type: type?.name ?? "Permit" });
    if (data.payment === "failed") flash.error(data.message ?? "The payment was not recorded.");
  }

  if (result) return <IssueDone result={result} brand={brand} onAnother={reset} />;

  const needCustomer = !customer && !(isNew && email.trim());
  const canIssue = !needCustomer && !!typeId && !!permitNumber.trim() && !busy;
  const errBorder = (f: string) => (errorField === f ? "border-red-500 ring-1 ring-red-300" : "border-slate-300");
  const input = "w-full rounded-lg border px-3 py-2 text-sm";

  return (
    <PageShell title="Issue a permit" subtitle="Sign a customer up in person: choose or add them, choose the permit, take the payment." maxWidth="max-w-3xl">
      <form onSubmit={(e) => void submit(e)} className="space-y-5">
        <Step n={1} title="Customer">
          {customer ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border bg-slate-50 px-3 py-2">
              <div className="min-w-0 text-sm">
                <div className="font-medium text-slate-800">{customer.displayName || customer.email}</div>
                <div className="text-slate-500">{customer.email}</div>
              </div>
              <button type="button" className="text-sm underline text-slate-500" onClick={() => setCustomer(null)}>
                Change
              </button>
            </div>
          ) : isNew ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm sm:col-span-3">
                <span className="mb-1 block text-slate-600">Email (their sign-in, and where the permit is sent)</span>
                <input autoFocus type="email" className={`${input} ${errBorder("email")}`} value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="mb-1 block text-slate-600">Full name</span>
                <input className={`${input} border-slate-300`} value={name} onChange={(e) => setName(e.target.value)} aria-label="Full name" />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-slate-600">Phone</span>
                <input className={`${input} border-slate-300`} value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Phone" />
              </label>
              <button type="button" className="text-left text-sm underline text-slate-500 sm:col-span-3" onClick={() => setIsNew(false)}>
                Find an existing customer instead
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                autoFocus
                className={`${input} border-slate-300`}
                placeholder="Search by name or email"
                aria-label="Search customers"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  // Enter picks the only match, or starts a new customer from a typed email.
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (matches.length === 1) {
                    setCustomer(matches[0]);
                    setSearch("");
                  } else if (matches.length === 0 && looksLikeEmail) startNew();
                }}
              />
              {(matches.length > 0 || search.trim()) && (
                <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border bg-white shadow-lg" role="listbox" aria-label="Customers">
                  {matches.map((u) => (
                    <li key={u.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                        onClick={() => {
                          setCustomer(u);
                          setSearch("");
                        }}
                      >
                        <span className="font-medium text-slate-800">{u.displayName || u.email}</span>
                        {u.displayName && <span className="ml-2 text-slate-500">{u.email}</span>}
                      </button>
                    </li>
                  ))}
                  <li>
                    <button type="button" className="block w-full border-t px-3 py-2 text-left text-sm font-medium hover:bg-slate-50" style={{ color: brand }} onClick={() => startNew()}>
                      + New customer{looksLikeEmail ? `: ${search.trim()}` : ""}
                    </button>
                  </li>
                </ul>
              )}
              <button type="button" className="mt-2 text-sm underline text-slate-500" onClick={() => startNew()}>
                New customer
              </button>
            </div>
          )}
        </Step>

        <Step n={2} title="Permit">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Permit type">
            {types.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={t.id === typeId}
                onClick={() => {
                  setTypeId(t.id);
                  numberTouched.current = false;
                  setAnswers({});
                  setHmAnswers({});
                }}
                className={`rounded-lg border px-3 py-2 text-sm font-medium ${t.id === typeId ? "text-white" : "text-slate-700 hover:bg-slate-50"}`}
                style={t.id === typeId ? { background: brand, borderColor: brand } : undefined}
              >
                {t.name}
              </button>
            ))}
          </div>

          {type && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {type.spatialMode === "spots" && (
                <label className="text-sm">
                  <span className="mb-1 block text-slate-600">Spot</span>
                  <select className={`${input} ${errBorder("permitSpotId")}`} value={spotId} onChange={(e) => setSpotId(e.target.value)} aria-label="Spot">
                    <option value="">Assign the next free spot</option>
                    {(type.spots ?? []).map((s) => (
                      <option key={s.id} value={s.id}>{s.label}</option>
                    ))}
                  </select>
                </label>
              )}
              {type.spatialMode === "spots" && mapData && spotPlaces.length > 0 && (
                <div className="sm:col-span-2">
                  <PlacePicker mapData={mapData} brand={brand} places={spotPlaces} selectedId={spotId} onSelect={setSpotId} height={260} />
                </div>
              )}
              {type.spatialMode === "mooring" && (
                <div className="space-y-2 sm:col-span-2">
                  <Segmented
                    label="Mooring"
                    value={mooringMode}
                    onChange={(v) => setMooringMode(v)}
                    brand={brand}
                    options={[
                      { value: "existing", label: "Existing mooring" },
                      { value: "new", label: "New location" },
                    ]}
                  />
                  {mooringMode === "existing" ? (
                    <>
                      <select className={`${input} ${errBorder("mooringId")}`} value={mooringId} onChange={(e) => setMooringId(e.target.value)} aria-label="Existing mooring">
                        <option value="">Choose an available mooring</option>
                        {availableMoorings.map((m) => (
                          <option key={m.id} value={m.id}>{m.label}</option>
                        ))}
                      </select>
                      {mapData && <PlacePicker mapData={mapData} brand={brand} places={moorings} selectedId={mooringId} onSelect={setMooringId} />}
                      {availableMoorings.length === 0 && <p className="text-xs text-slate-500">No mooring is available. Choose New location to place one.</p>}
                    </>
                  ) : (
                    <>
                      {mapData && (
                        <PlacePicker mapData={mapData} brand={brand} places={moorings} allowNew newPoint={newPoint} onNewPoint={(lng, lat) => void placeNew(lng, lat)} radiusM={radiusM} valid={placement?.valid ?? null} />
                      )}
                      <p role="status" aria-label="Placement" className={`text-xs ${placement == null ? "text-slate-500" : placement.valid ? "text-green-700" : "text-red-700"}`}>
                        {!newPoint
                          ? "Click the map where the new mooring goes. Drag the pin to adjust it."
                          : placement == null
                            ? "Checking the location…"
                            : placement.valid
                              ? `✓ Allowed here (${newPoint.lat.toFixed(5)}, ${newPoint.lng.toFixed(5)}).`
                              : `✗ Not allowed here: ${placement.reasons.join(", ") || "outside the mooring fields"}.`}
                      </p>
                    </>
                  )}
                </div>
              )}
              <label className="text-sm">
                <span className="mb-1 block text-slate-600">Permit number</span>
                <input
                  className={`${input} ${errBorder("permitNumber")}`}
                  value={permitNumber}
                  onChange={(e) => {
                    numberTouched.current = true;
                    setPermitNumber(e.target.value);
                  }}
                  aria-label="Permit number"
                  placeholder="e.g. K-101"
                />
              </label>

              {needsVessel && (
                <div className="sm:col-span-2 grid gap-3 sm:grid-cols-3">
                  {customerVessels.length > 0 && (
                    <label className="text-sm sm:col-span-3">
                      <span className="mb-1 block text-slate-600">Boat</span>
                      <select className={`${input} border-slate-300`} value={vesselId} onChange={(e) => setVesselId(e.target.value)} aria-label="Boat">
                        {customerVessels.map((v) => (
                          <option key={v.id} value={v.id}>{v.name} · {v.typeName} · {v.lengthFt} ft</option>
                        ))}
                        <option value="">Another boat…</option>
                      </select>
                    </label>
                  )}
                  {!chosenVessel && (
                    <>
                      <label className="text-sm">
                        <span className="mb-1 block text-slate-600">Boat name</span>
                        <input className={`${input} border-slate-300`} value={vesselName} onChange={(e) => setVesselName(e.target.value)} aria-label="Boat name" />
                      </label>
                      <label className="text-sm">
                        <span className="mb-1 block text-slate-600">Boat type</span>
                        <input list="issue-vessel-types" className={`${input} border-slate-300`} value={vesselType} onChange={(e) => setVesselType(e.target.value)} aria-label="Boat type" />
                        <datalist id="issue-vessel-types">
                          {vesselTypes.map((v) => <option key={v} value={v} />)}
                        </datalist>
                      </label>
                      <label className="text-sm">
                        <span className="mb-1 block text-slate-600">Length (ft)</span>
                        <input inputMode="decimal" className={`${input} border-slate-300`} value={vesselLoa} onChange={(e) => setVesselLoa(e.target.value)} aria-label="Length (ft)" />
                      </label>
                    </>
                  )}
                </div>
              )}

              {applicantFields.map((f) => (
                <div key={f.id} className="sm:col-span-2">
                  <FieldInput f={f} value={answers[f.id!]} onChange={(v) => setAnswers((s) => ({ ...s, [f.id!]: v }))} prefix="issue-field" />
                </div>
              ))}
              {hmFields.length > 0 && (
                <div className="sm:col-span-2 space-y-3 rounded-lg border bg-slate-50 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Harbormaster fields</p>
                  {hmFields.map((f) => (
                    <FieldInput key={f.id} f={f} value={hmAnswers[f.id!]} onChange={(v) => setHmAnswers((s) => ({ ...s, [f.id!]: v }))} prefix="issue-hm" />
                  ))}
                </div>
              )}
            </div>
          )}
        </Step>

        <Step n={3} title="Payment">
          {!type ? (
            <p className="text-sm text-slate-500">Choose a permit to see its fee.</p>
          ) : feeCents == null ? (
            <p className="text-sm text-slate-400">Pricing…</p>
          ) : feeCents === 0 ? (
            <p className="text-sm text-slate-600">This permit is free. Nothing to collect.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-700">
                Fee <span className="text-lg font-semibold text-slate-900">{money(feeCents)}</span>
                {type.pricingMode === "per_foot" && !loaFt && <span className="ml-2 text-xs text-amber-700">Enter the boat's length for the per-foot price.</span>}
              </p>
              <Segmented
                label="Payment"
                value={payment}
                onChange={setPayment}
                brand={brand}
                options={[
                  { value: "paid", label: "Paid now" },
                  { value: "invoice", label: "Pay online now" },
                  { value: "waive", label: "No charge" },
                ]}
              />
              {payment === "paid" && (
                <div className="flex flex-wrap items-end gap-3">
                  <Segmented
                    label="Paid by"
                    value={method}
                    onChange={setMethod}
                    brand={brand}
                    options={[
                      { value: "cash", label: "Cash" },
                      { value: "check", label: "Check" },
                      { value: "other", label: "Other" },
                    ]}
                  />
                  <label className="text-sm">
                    <span className="mb-1 block text-slate-600">Reference (optional)</span>
                    <input className="w-40 rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder={method === "check" ? "Check #" : "Receipt #"} value={reference} onChange={(e) => setReference(e.target.value)} aria-label="Reference" />
                  </label>
                </div>
              )}
              {payment === "invoice" && (
                <p className="text-xs text-slate-500">
                  We email the invoice. The customer can pay it on their phone right here, or later, whole or in part. You'll see it arrive.
                </p>
              )}
              {payment === "waive" && <p className="text-xs text-slate-500">The fee is waived: its invoice is voided and nothing is owed.</p>}
            </div>
          )}
        </Step>

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            {needCustomer ? "Choose or add the customer." : !typeId ? "Choose the permit." : !permitNumber.trim() ? "Enter the permit number." : "Ready."}
          </p>
          <Button type="submit" disabled={!canIssue}>
            {busy
              ? "Issuing…"
              : feeCents && feeCents > 0 && payment === "paid"
                ? `Issue permit · collect ${money(feeCents)}`
                : "Issue permit"}
          </Button>
        </div>
      </form>
    </PageShell>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-white p-5 shadow-sm" aria-labelledby={`issue-step-${n}`}>
      <h2 id={`issue-step-${n}`} className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[11px] text-white">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Segmented<V extends string>({ label, value, onChange, options, brand }: { label: string; value: V; onChange: (v: V) => void; options: { value: V; label: string }[]; brand: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-lg border">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`px-3 py-2 text-sm font-medium ${o.value === value ? "text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
          style={o.value === value ? { background: brand } : undefined}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function FieldInput({ f, value, onChange, prefix }: { f: Field; value: unknown; onChange: (v: unknown) => void; prefix: string }) {
  return (
    <DynamicField
      field={{ key: f.id!, label: f.label, type: f.type as FieldKind, required: requiredAtSubmit(f.requirement), options: f.options ?? undefined }}
      value={value}
      onChange={onChange}
      idPrefix={prefix}
    />
  );
}

// IssueDone is the result: what was issued, how the fee was settled, and the next steps.
function IssueDone({ result, brand, onAnother }: { result: { res: IssueResult; who: string; type: string }; brand: string; onAnother: (keepCustomer: boolean) => void }) {
  const { res, who, type } = result;
  const settled: Record<string, string> = {
    paid: `Paid ${money(res.feeCents)}.`,
    invoice: res.newCustomer
      ? `Welcome email sent with a link to set a password and pay ${money(res.feeCents)}.`
      : `Invoice for ${money(res.feeCents)} emailed to the customer.`,
    waived: "Fee waived. Nothing is owed.",
    none: "No fee.",
    failed: res.message ?? "The payment was not recorded. Settle it from the invoice.",
  };
  return (
    <PageShell title="Permit issued" maxWidth="max-w-3xl">
      <section role="status" aria-label="Permit issued" className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
        <p className="text-lg font-semibold text-emerald-900">
          {type} #{res.permitNumber} issued to {who}.
        </p>
        <ul className="mt-2 space-y-1 text-sm text-emerald-900">
          <li className={res.payment === "failed" ? "font-medium text-red-700" : ""}>{settled[res.payment] ?? ""}</li>
          {res.newCustomer && res.payment !== "invoice" && <li>We created their account and emailed them a link to set a password.</li>}
          {res.conditional && <li>Their profile is incomplete, so the permit is conditional until they finish it.</li>}
          {!res.newCustomer && <li>The permit was emailed to them.</li>}
        </ul>
        {res.payment === "invoice" && res.invoiceId && <InvoiceWatch invoiceId={res.invoiceId} canResend={!res.newCustomer} />}
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to={`/admin/permits/${res.permitNumber || res.applicationId}`} className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: brand }}>
            Open the permit
          </Link>
          <Link to={`/admin/users/${res.customerUserId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
            Open the customer
          </Link>
          {res.invoiceId && res.payment !== "waived" && (
            <Link to={`/admin/invoices/${res.invoiceId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
              Open the invoice
            </Link>
          )}
          <button type="button" className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700" onClick={() => onAnother(true)}>
            Another permit for {who}
          </button>
          <button type="button" className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700" onClick={() => onAnother(false)}>
            New customer
          </button>
        </div>
      </section>
    </PageShell>
  );
}

// InvoiceWatch follows the invoice while the customer pays on their phone at the counter: it
// reads the invoice every few seconds and says when the money arrives. It stops once the invoice
// is settled, or after about ten minutes.
function InvoiceWatch({ invoiceId, canResend }: { invoiceId: string; canResend: boolean }) {
  const flash = useFlash();
  const [inv, setInv] = useState<components["schemas"]["Invoice"] | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let tries = 0;
    let stop = false;
    const tick = async () => {
      const { data } = await api.GET("/invoices/{id}", { params: { path: { id: invoiceId } } });
      if (stop) return;
      if (data) setInv(data);
      const clearing = (data?.payments ?? []).some((p) => p.status === "processing");
      if (data && (data.status !== "open" || data.balanceCents === 0 || clearing)) return;
      if (++tries >= 200) {
        setGaveUp(true);
        return;
      }
      timer = window.setTimeout(() => void tick(), 3000);
    };
    let timer = window.setTimeout(() => void tick(), 0);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [invoiceId]);

  const clearing = (inv?.payments ?? []).some((p) => p.status === "processing");
  const paid = !!inv && (inv.status === "paid" || inv.balanceCents === 0);
  async function resend() {
    const { response } = await api.POST("/admin/invoices/{id}/resend", { params: { path: { id: invoiceId } } });
    if (response.ok) flash.success("Invoice email sent again.");
    else flash.error("Couldn't resend the email.");
  }
  return (
    <div role="status" aria-label="Invoice payment" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-white p-3 text-sm">
      <span className={paid ? "font-medium text-emerald-700" : "text-slate-700"}>
        {paid
          ? `Paid ✓ ${money(inv!.totalCents)}.`
          : clearing
            ? "Bank payment started. It clears in up to 4 business days; the permit stays issued."
            : gaveUp
              ? "No payment yet. They can pay later from the email."
              : `Waiting for payment of ${inv ? money(inv.balanceCents) : "the invoice"}…`}
      </span>
      {!paid && canResend && (
        <button type="button" className="text-sm underline text-slate-600" onClick={() => void resend()}>
          Resend the invoice email
        </button>
      )}
    </div>
  );
}
