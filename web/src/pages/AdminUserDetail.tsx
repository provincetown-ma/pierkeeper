import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { components } from "@harbor/core";
import type { AddressValue } from "../ui/DynamicField";
import { usePageTitle } from "../usePageTitle";
import { useParams } from "react-router-dom";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";

type AdminUser = components["schemas"]["AdminUser"];
type Vessel = components["schemas"]["Vessel"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];
type MyProfile = components["schemas"]["MyProfile"];
type ProfileField = components["schemas"]["ProfileField"];

const TODAY = () => new Date().toISOString().slice(0, 10);

/** A range string like "2024-01-01 – 2025-01-01", or "—" when neither date is set. */
function dateRange(p: InsurancePolicy): string {
  const f = p.effectiveDate ?? "";
  const e = p.expiryDate ?? "";
  if (!f && !e) return "—";
  return `${f || "?"} – ${e || "?"}`;
}

// Surface the registration / town-permit identifiers when present (mirrors AdminVessels).
function permitRef(v: Vessel): string | null {
  const fv = v.fieldValues as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof fv?.registration_number === "string" && fv.registration_number)
    parts.push(`Reg ${fv.registration_number}`);
  if (typeof fv?.town_permit_number === "string" && fv.town_permit_number)
    parts.push(`Town permit ${fv.town_permit_number}`);
  return parts.length ? parts.join(" · ") : null;
}

/** Title-case a snake_case field_key → a human label (e.g. `draft_ft` → "Draft Ft"). */
function humanizeKey(key: string): string {
  return key
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** Format an address value object onto comma-joined lines; "—" when empty. */
function formatAddress(v: unknown): string {
  const a = (v as AddressValue | undefined) ?? {};
  const parts = [a.street, a.street2, a.city, a.state, a.zip]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);
  return parts.length ? parts.join(", ") : "—";
}

/** Render any scalar / boolean / address profile value as display text. */
function formatProfileValue(type: ProfileField["type"], v: unknown): string {
  if (v == null || v === "") return "—";
  if (type === "address") return formatAddress(v);
  if (type === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/** Render any vessel field value (no schema) as display text. */
function formatFieldValue(v: unknown): string {
  if (v == null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function ExpiredBadge() {
  return (
    <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700">
      Expired
    </span>
  );
}

/** A read-only key/value row. */
function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-slate-800 text-right">{value}</dd>
    </div>
  );
}

function VesselCard({
  v,
  linked,
}: {
  v: Vessel;
  linked: InsurancePolicy | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  const ref = permitRef(v);
  const fv = v.fieldValues as Record<string, unknown>;
  const entries = Object.entries(fv ?? {});
  const policyExpired = !!linked?.expiryDate && linked.expiryDate < TODAY();
  return (
    <Card className="p-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-800 truncate">{v.name}</span>
            {v.commercial && (
              <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                commercial
              </span>
            )}
          </div>
          {ref && <div className="mt-1 text-xs text-slate-400">{ref}</div>}
          {v.insurancePolicyId ? (
            linked && (
              <div className="mt-1 text-xs text-slate-500">
                Insurance: {linked.insuredName}
              </div>
            )
          ) : (
            <div className="mt-1 text-xs text-slate-300">No insurance</div>
          )}
        </div>
        <div className="shrink-0 text-right text-sm">
          <div className="text-slate-700">{v.typeName}</div>
          <div className="text-slate-400">{v.lengthFt} ft</div>
          <div className="mt-1 text-xs text-slate-400">{open ? "Hide details ▲" : "View details ▼"}</div>
        </div>
      </button>

      {open && (
        <div className="mt-3 border-t border-slate-100 pt-3 space-y-3 text-sm">
          <dl className="space-y-1.5">
            <Row label="Type" value={v.typeName} />
            <Row label="Length" value={`${v.lengthFt} ft`} />
            <Row label="Commercial" value={v.commercial ? "Yes" : "No"} />
            {entries.map(([k, val]) => (
              <Row key={k} label={humanizeKey(k)} value={formatFieldValue(val)} />
            ))}
          </dl>

          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Insurance
            </div>
            {v.insurancePolicyId && linked ? (
              <dl className="mt-1.5 space-y-1.5">
                <Row
                  label="Insured name"
                  value={
                    <span className="inline-flex items-center gap-2">
                      {linked.insuredName}
                      {policyExpired && <ExpiredBadge />}
                    </span>
                  }
                />
                <Row label="Provider" value={linked.provider || "—"} />
                <Row label="Policy number" value={linked.policyNumber || "—"} />
                <Row label="Effective" value={linked.effectiveDate || "—"} />
                <Row label="Expiry" value={linked.expiryDate || "—"} />
              </dl>
            ) : (
              <div className="mt-1 text-sm text-slate-400">No insurance policy linked.</div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function PolicyCard({ p }: { p: InsurancePolicy }) {
  const [open, setOpen] = useState(false);
  const expired = !!p.expiryDate && p.expiryDate < TODAY();
  const detail = [p.provider, p.policyNumber].filter(Boolean).join(" · ");
  return (
    <Card className="p-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="w-full text-left"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-800 truncate">{p.insuredName}</span>
              {expired && <ExpiredBadge />}
            </div>
            {detail && <div className="mt-1 text-sm text-slate-500">{detail}</div>}
            <div className="mt-1 text-xs text-slate-400">{dateRange(p)}</div>
          </div>
          <div className="shrink-0 text-xs text-slate-400">{open ? "Hide ▲" : "Details ▼"}</div>
        </div>
      </button>

      {open && (
        <dl className="mt-3 border-t border-slate-100 pt-3 space-y-1.5 text-sm">
          <Row label="Insured name" value={p.insuredName} />
          <Row label="Provider" value={p.provider || "—"} />
          <Row label="Policy number" value={p.policyNumber || "—"} />
          <Row label="Effective date" value={p.effectiveDate || "—"} />
          <Row label="Expiry date" value={p.expiryDate || "—"} />
          <Row label="Status" value={expired ? <ExpiredBadge /> : "Active"} />
        </dl>
      )}
    </Card>
  );
}

export default function AdminUserDetail() {
  usePageTitle("User");
  const { id = "" } = useParams();
  const flash = useFlash();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [vessels, setVessels] = useState<Vessel[] | null>(null);
  const [policies, setPolicies] = useState<InsurancePolicy[] | null>(null);
  const [profile, setProfile] = useState<MyProfile | null>(null);
  // Terminal not-found flag: drives the body when `user` is null (NOT flash —
  // that would leave the body stuck on "Loading…").
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/users/{id}", { params: { path: { id } } });
    if (response.status !== 200 || !data) {
      setNotFound(true);
      return;
    }
    setUser(data);
    const { data: vs } = await api.GET("/admin/users/{id}/vessels", { params: { path: { id } } });
    setVessels((vs as Vessel[]) ?? []);
    const { data: ps } = await api.GET("/admin/users/{id}/insurance", { params: { path: { id } } });
    setPolicies((ps as InsurancePolicy[]) ?? []);
    const { data: pr } = await api.GET("/admin/users/{id}/profile", { params: { path: { id } } });
    setProfile((pr as MyProfile) ?? null);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function deactivate() {
    if (!user) return;
    await apiCall(
      () => api.POST("/admin/users/{id}/deactivate", { params: { path: { id: user.id } } }),
      { flash, success: "Admin deactivated.", onSuccess: () => void load() },
    );
  }

  async function reactivate() {
    if (!user) return;
    await apiCall(
      () => api.POST("/admin/users/{id}/reactivate", { params: { path: { id: user.id } } }),
      { flash, success: "Admin reactivated.", onSuccess: () => void load() },
    );
  }

  // Terminal not-found / loading body. Renders off local state, not flash.
  if (!user) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-50 text-slate-400">
        {notFound ? "User not found." : "Loading…"}
      </main>
    );
  }

  // Profile fields with a value present, in schema order (empties still shown as "—").
  const profileFields = profile?.fields ?? [];
  const profileValues = (profile?.values ?? {}) as Record<string, unknown>;

  return (
    <PageShell title={user.email} backLink={{ to: "/admin/users", label: "Users" }}>
      <Card className="p-5 space-y-4">
        <dl className="space-y-2 text-sm">
          <Row label="Email" value={user.email} />
          <Row label="Role" value={user.role} />
          <Row label="Display name" value={user.displayName ?? "—"} />
          <Row label="Status" value={user.status} />
          <Row label="Email verified" value={user.emailVerified ? "verified" : "unverified"} />
          <Row label="Vessels" value={user.vesselCount ?? 0} />
        </dl>

        {user.status === "active" && (
          <Button variant="secondary" onClick={() => void deactivate()}>Deactivate</Button>
        )}
        {user.status === "deactivated" && (
          <Button onClick={() => void reactivate()}>Reactivate</Button>
        )}
      </Card>

      <section className="mt-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Profile</h2>
        {profile === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : profileFields.length === 0 ? (
          <p className="text-sm text-slate-400">No profile information.</p>
        ) : (
          <Card className="p-4">
            <dl className="space-y-2 text-sm">
              {profileFields.map((f) => (
                <Row
                  key={f.key}
                  label={f.label}
                  value={
                    f.type === "address" ? (
                      <span className="whitespace-pre-line">
                        {formatProfileValue("address", profileValues[f.key])}
                      </span>
                    ) : (
                      formatProfileValue(f.type, profileValues[f.key])
                    )
                  }
                />
              ))}
            </dl>
          </Card>
        )}
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Vessels</h2>
        {vessels === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : vessels.length === 0 ? (
          <p className="text-sm text-slate-400">No vessels.</p>
        ) : (
          vessels.map((v) => {
            // Cross-reference the linked policy against the (separately fetched)
            // insurance list. Null while policies still load → show nothing yet.
            const linked = v.insurancePolicyId
              ? (policies ?? []).find((p) => p.id === v.insurancePolicyId)
              : null;
            return <VesselCard key={v.id} v={v} linked={linked} />;
          })
        )}
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Insurance policies</h2>
        {policies === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : policies.length === 0 ? (
          <p className="text-sm text-slate-400">No insurance policies.</p>
        ) : (
          policies.map((p) => <PolicyCard key={p.id} p={p} />)
        )}
      </section>
    </PageShell>
  );
}
