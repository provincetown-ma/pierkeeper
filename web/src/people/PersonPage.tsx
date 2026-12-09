import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import type { components } from "@harbor/core";
import { Logbook } from "../activity/Logbook";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { buildRecords, type HMRecord } from "../lib/records";
import { myApplicationRecord, myPermitRecord } from "../lib/myRecords";
import { formatWaitingSince, waitlistRank } from "../lib/queueLane";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { RecordCard } from "../ui/RecordCard";
import { InvoiceRow } from "../invoice/InvoiceRow";
import { InvoiceStatusBadge } from "../invoice/InvoiceStatusBadge";
import { ProfileSummary } from "./ProfileSummary";
import { ProfileForm } from "./ProfileForm";
import { VesselCard } from "./VesselCard";
import { PersonAvatar, personPhotoUrl } from "./PersonAvatar";
import { PersonPhotoPicker } from "./PersonPhotoPicker";
import { InsuranceCard } from "./InsuranceSummary";
import { Badge, PersonHeader, PersonSection, type WaitlistStanding } from "./PersonHeader";
import { Tabs } from "../ui/Tabs";
import { can, PERMISSION_RECORD_SALES, PERMISSION_SEND_MESSAGES } from "../auth/permissions";
import { CustomerAccountSection, MyAccountSection } from "../sales/AccountSections";
import { MemberPermissionsSection } from "./MemberPermissions";
import { PersonContactSection } from "./PersonContactSection";
import { personLabel } from "./display";
import { formatPhone } from "../lib/phone";
import { BlockPersonDialog } from "./BlockPersonDialog";
import { invoiceInDates, invoiceInTab, recordInYear, recordTabs, yearRange, type InvoiceTab, type RecordTab } from "../lib/personFilters";

type AdminUser = components["schemas"]["AdminUser"];
type MyProfile = components["schemas"]["MyProfile"];
type Vessel = components["schemas"]["Vessel"];
type Policy = components["schemas"]["InsurancePolicy"];
type Invoice = components["schemas"]["Invoice"];

// Everything the page shows, in one shape for both modes.
type Person = {
  userId?: string;
  name: string;
  email: string;
  admin?: AdminUser; // admin mode only: role, account status, verification
  profile: MyProfile;
  vessels: Vessel[];
  policies: Policy[];
  records: { record: HMRecord; needsAction: boolean }[];
  invoices: Invoice[];
};

const DONE_APPS = new Set(["granted", "rejected", "withdrawn"]);

// PersonPage is THE page for one person, in two contexts; the URL decides which (convention #20):
//   personal (/account)          — the signed-in person's own account: their permits and
//                                  applications, invoices, profile, vessels and insurance, with
//                                  links to the pages that edit and pay them.
//   admin    (/admin/users/:id)  — the same person as the harbormaster sees them, plus the
//                                  admin-only detail: role, account status and verification,
//                                  deactivate/reactivate, the profile edited in place, the
//                                  invoice actions, and admin links on every record.
// The sections render once here; the mode decides only what is added and where links go.
export default function PersonPage({ mode }: { mode: "personal" | "admin" }) {
  const asAdmin = mode === "admin";
  const { id = "" } = useParams();
  const brand = useBrand();
  const flash = useFlash();
  const { me } = useAuth();
  const [person, setPerson] = useState<Person | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  // The tabs start where the person most likely needs to look; null = not chosen yet.
  const [recordTab, setRecordTab] = useState<RecordTab | null>(null);
  const [invoiceTab, setInvoiceTab] = useState<InvoiceTab | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Most permits are for a season: typing a year narrows each list to it.
  const [recordYear, setRecordYear] = useState("");
  const [invoiceYear, setInvoiceYear] = useState("");
  usePageTitle(asAdmin ? "User" : "My account");

  const load = useCallback(async () => {
    if (asAdmin) {
      const { data: user, response } = await api.GET("/admin/users/{id}", { params: { path: { id } } });
      if (response.status !== 200 || !user) {
        setNotFound(true);
        return;
      }
      const path = { params: { path: { id } } };
      const [profile, vessels, policies, apps, permits, invoices] = await Promise.all([
        api.GET("/admin/users/{id}/profile", path),
        api.GET("/admin/users/{id}/vessels", path),
        api.GET("/admin/users/{id}/insurance", path),
        api.GET("/admin/applications", { params: { query: { userId: id } } }),
        api.GET("/admin/permits", { params: { query: { holderUserId: id } } }),
        api.GET("/admin/invoices", { params: { query: { holderUserId: id } } }),
      ]);
      const records = buildRecords(apps.data ?? [], permits.data ?? []).map((r) => ({ record: r, needsAction: r.lane === "action" }));
      setPerson({
        userId: user.id,
        name: personLabel(user),
        email: user.email || formatPhone(user.phone),
        admin: user,
        profile: profile.data ?? { fields: [], values: {} },
        vessels: vessels.data ?? [],
        policies: policies.data ?? [],
        records,
        invoices: invoices.data ?? [],
      });
      return;
    }
    const [profile, vessels, policies, apps, permits, charges, invoices] = await Promise.all([
      api.GET("/me/profile"),
      api.GET("/vessels/mine"),
      api.GET("/insurance-policies/mine"),
      api.GET("/applications/mine"),
      api.GET("/permits/mine"),
      api.GET("/charges/mine"),
      api.GET("/invoices/mine"),
    ]);
    const allCharges = charges.data?.charges ?? [];
    const records = [
      ...(apps.data ?? [])
        .filter((a) => !DONE_APPS.has(a.status))
        .map((a) => myApplicationRecord(a, allCharges.filter((c) => c.applicationId === a.id && !c.permitId))),
      ...(permits.data ?? []).map((p) => myPermitRecord(p, allCharges.filter((c) => c.permitId === p.id))),
    ];
    setPerson({
      name: me?.displayName || me?.email || "",
      email: me?.email ?? "",
      profile: profile.data ?? { fields: [], values: {} },
      vessels: vessels.data ?? [],
      policies: policies.data ?? [],
      records,
      invoices: invoices.data?.invoices ?? [],
    });
  }, [asAdmin, id, me?.displayName, me?.email]);

  // A failed request (the network dropped) must not leave the page loading forever with an
  // unhandled error: say so, and let the person reload.
  const reload = useCallback(() => {
    load().catch(() => flash.error("This page could not load. Check your connection and reload the page."));
  }, [load, flash]);

  useEffect(() => {
    reload();
  }, [reload]);

  const [confirmBlock, setConfirmBlock] = useState(false);
  async function setStatus(action: "deactivate" | "reactivate") {
    const path = { params: { path: { id } } };
    await apiCall(
      () => (action === "deactivate" ? api.POST("/admin/users/{id}/deactivate", path) : api.POST("/admin/users/{id}/reactivate", path)),
      { flash, success: action === "deactivate" ? "Blocked in your towns." : "Unblocked.", onSuccess: reload },
    );
  }

  const back = asAdmin ? { to: "/console/users", label: "Users" } : undefined;
  if (notFound) {
    return (
      <PageShell title="User not found" backLink={back}>
        <p className="text-slate-500">We couldn't find that user.</p>
      </PageShell>
    );
  }
  if (!person) {
    return (
      <PageShell title={asAdmin ? "User" : "My account"} backLink={back}>
        <p className="text-slate-400">Loading…</p>
      </PageShell>
    );
  }

  const p = person;
  const values = (p.profile.values ?? {}) as Record<string, unknown>;
  const openInvoices = p.invoices.filter((i) => i.status === "open" && i.balanceCents > 0);
  const balanceCents = openInvoices.reduce((n, i) => n + i.balanceCents, 0);
  const activePermits = p.records.filter((r) => r.record.statusKind === "permit" && r.record.status === "active").length;
  const inProgress = p.records.filter((r) => r.record.statusKind === "application" && !DONE_APPS.has(r.record.status)).length;
  const waitlists: WaitlistStanding[] = p.records
    .filter(
      ({ record: r }) =>
        r.statusKind === "application" &&
        (r.status === "waitlisted" || r.status === "offered") &&
        r.waitlistPosition != null,
    )
    .map(({ record: r }) => ({
      key: r.key,
      permitTypeName: r.typeName,
      status: r.status,
      position: r.waitlistPosition as number,
      size: r.waitlistSize,
      href: r.href,
    }));
  // Needs action first, then the rest.
  const records = [...p.records].sort((a, b) => Number(b.needsAction) - Number(a.needsAction));
  const inYear = records.filter((r) => recordInYear(r.record, recordYear));
  const inRecordTab = (t: RecordTab) => inYear.filter((r) => recordTabs(r.record).includes(t));
  const pendingCount = inRecordTab("pending").length;
  // Open on Pending when something is outstanding, else on Active.
  const rTab: RecordTab = recordTab ?? (pendingCount > 0 ? "pending" : "active");
  const shownRecords = inRecordTab(rTab);
  const datedInvoices = p.invoices.filter((i) => invoiceInDates(i.issuedAt, from, to));
  const dueCount = datedInvoices.filter((i) => invoiceInTab(i, "due")).length;
  const iTab: InvoiceTab = invoiceTab ?? (p.invoices.some((i) => invoiceInTab(i, "due")) ? "due" : "all");
  const shownInvoices = datedInvoices.filter((i) => invoiceInTab(i, iTab));
  const RECORD_EMPTY: Record<RecordTab, string> = {
    pending: "Nothing is outstanding.",
    active: "No active permits.",
    expired: "Nothing expired or closed.",
  };
  const INVOICE_EMPTY: Record<InvoiceTab, string> = { due: "Nothing is due.", paid: "No paid invoices.", all: "No invoices." };
  const a = p.admin;

  return (
    <PageShell title={asAdmin ? p.name : "My account"} backLink={back} maxWidth="max-w-5xl">
      <PersonHeader
        name={p.name}
        email={p.email}
        brand={brand}
        avatar={
          asAdmin ? (
            <PersonAvatar name={p.name} photoUrl={personPhotoUrl("admin", id, a?.photoUpdatedAt)} brand={brand} size="md" />
          ) : (
            <PersonPhotoPicker size="md" />
          )
        }
        activePermits={activePermits}
        inProgress={inProgress}
        balanceCents={balanceCents}
        waitlists={waitlists}
        badges={
          a && (
            <>
              <Badge tone={a.role === "admin" ? "amber" : "slate"}>{a.role === "admin" ? "Admin" : "Customer"}</Badge>
              <Badge tone={a.status === "active" ? "green" : "red"}>{a.status === "active" ? "Active account" : "Blocked"}</Badge>
              {a.email ? (
                <Badge tone={a.emailVerified ? "green" : "amber"}>{a.emailVerified ? "Email verified" : "Email not verified"}</Badge>
              ) : (
                <Badge tone="amber">No sign-in yet</Badge>
              )}
            </>
          )
        }
        actions={
          a ? (
            a.status === "active" ? (
              <>
                <Link to={`/console/issue?customer=${a.id}`} className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: brand }}>
                  Issue a permit
                </Link>
                {can(me, PERMISSION_RECORD_SALES) && (
                  <Link to={`/console/sell?customer=${a.id}`} className="rounded-lg border px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                    Sell
                  </Link>
                )}
                {can(me, PERMISSION_SEND_MESSAGES) && (
                  <Link to={`/console/messages/new?to=${a.id}`} className="rounded-lg border px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                    Send a message
                  </Link>
                )}
                <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmBlock(true)}>
                  Block in my towns
                </Button>
              </>
            ) : (
              <Button type="button" size="sm" onClick={() => void setStatus("reactivate")}>
                Unblock
              </Button>
            )
          ) : (
            <Link to="/account/profile" className="text-sm font-medium hover:underline" style={{ color: brand }}>
              Edit my profile
            </Link>
          )
        }
      />

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <PersonSection
            title="Permits & applications"
            action={
              !asAdmin && (
                <Link to="/applications" className="text-sm hover:underline" style={{ color: brand }}>
                  Pay or reply in My permits →
                </Link>
              )
            }
          >
            {records.length === 0 ? (
              <Card className="p-4 text-sm text-slate-500">
                {asAdmin ? "No permits or applications." : (
                  <>
                    No permits or applications yet.{" "}
                    <Link to="/apply" className="underline" style={{ color: brand }}>Apply for a permit →</Link>
                  </>
                )}
              </Card>
            ) : (
              <>
              <div className="flex flex-wrap items-end justify-between gap-3">
              <Tabs
                label="Permits and applications"
                brand={brand}
                value={rTab}
                onChange={setRecordTab}
                tabs={[
                  { key: "pending", label: "Pending", count: pendingCount },
                  { key: "active", label: "Active", count: inRecordTab("active").length },
                  { key: "expired", label: "Expired", count: inRecordTab("expired").length },
                ]}
              />
              <YearField label="Permit year" value={recordYear} onChange={setRecordYear} />
              </div>
              {shownRecords.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">{/^\d{4}$/.test(recordYear) ? `Nothing here for ${recordYear}.` : RECORD_EMPTY[rTab]}</p>
              ) : (
              <ul className="mt-3 space-y-3">
                {shownRecords.map(({ record, needsAction }) => (
                  // The reader already knows whose page this is, so every card leads with the type.
                  <RecordCard key={record.key} record={record} brand={brand} mode="personal" needsAction={needsAction}>
                    <WaitlistRowNote record={record} />
                  </RecordCard>
                ))}
              </ul>
              )}
              </>
            )}
          </PersonSection>

          <PersonSection title="Invoices">
            {p.invoices.length === 0 ? (
              <Card className="p-4 text-sm text-slate-500">No invoices.</Card>
            ) : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <Tabs
                    label="Invoices"
                    brand={brand}
                    value={iTab}
                    onChange={setInvoiceTab}
                    tabs={[
                      { key: "due", label: "Due", count: dueCount },
                      { key: "paid", label: "Paid", count: datedInvoices.filter((i) => invoiceInTab(i, "paid")).length },
                      { key: "all", label: "All", count: datedInvoices.length },
                    ]}
                  />
                  {/* Issued between two dates, both inclusive; either may be left empty. */}
                  <div className="flex flex-wrap items-end gap-2 text-xs text-slate-500">
                    <YearField
                      label="Invoice year"
                      value={invoiceYear}
                      onChange={(y) => {
                        setInvoiceYear(y);
                        // The year is a shortcut for its dates; they stay visible and editable.
                        const r = yearRange(y);
                        if (r) {
                          setFrom(r.from);
                          setTo(r.to);
                        } else if (!y) {
                          setFrom("");
                          setTo("");
                        }
                      }}
                    />
                    <label>
                      <span className="block">Issued from</span>
                      <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setInvoiceYear(""); }} className="rounded-sm border border-slate-300 px-2 py-1 text-sm text-slate-800" />
                    </label>
                    <label>
                      <span className="block">to</span>
                      <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setInvoiceYear(""); }} className="rounded-sm border border-slate-300 px-2 py-1 text-sm text-slate-800" />
                    </label>
                    {(from || to) && (
                      <button type="button" className="pb-1 underline" onClick={() => { setFrom(""); setTo(""); setInvoiceYear(""); }}>
                        Clear dates
                      </button>
                    )}
                  </div>
                </div>
                {shownInvoices.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500">{from || to ? "No invoices in these dates." : INVOICE_EMPTY[iTab]}</p>
                ) : asAdmin ? (
              <ul className="mt-3 space-y-2">
                {shownInvoices.map((inv) => (
                  <InvoiceRow key={inv.id} invoice={inv} onChange={load} />
                ))}
              </ul>
                ) : (
              <ul className="mt-3 divide-y rounded-xl border bg-white">
                {shownInvoices.map((inv) => (
                  <li key={inv.id}>
                    <Link to={`/invoices/${inv.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                      <span className="min-w-0">
                        <span className="block font-mono text-sm font-medium text-slate-800">Invoice {inv.reference}</span>
                        <span className="block text-xs text-slate-500">Issued {new Date(inv.issuedAt).toLocaleDateString()}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-3 text-sm">
                        {inv.balanceCents > 0 && <span className="font-medium text-amber-700">{money(inv.balanceCents)} due</span>}
                        <span className="tabular-nums text-slate-700">{money(inv.totalCents)}</span>
                        <InvoiceStatusBadge status={inv.status} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
                )}
              </>
            )}
          </PersonSection>
        </div>

        <div className="space-y-6">
          {a && (
            <PersonContactSection
              user={a}
              onChange={(u) =>
                setPerson((cur) => (cur ? { ...cur, admin: u, name: personLabel(u), email: u.email || formatPhone(u.phone) } : cur))
              }
            />
          )}
          {a?.role === "admin" && <MemberPermissionsSection userId={a.id} />}
          {a ? <CustomerAccountSection userId={a.id} /> : !asAdmin && <MyAccountSection />}
          <PersonSection
            title="Profile"
            action={
              asAdmin ? (
                !editingProfile && p.profile.fields.length > 0 && (
                  <button type="button" onClick={() => setEditingProfile(true)} className="text-sm hover:underline" style={{ color: brand }}>
                    Edit profile
                  </button>
                )
              ) : (
                <Link to="/account/profile" className="text-sm hover:underline" style={{ color: brand }}>
                  Edit
                </Link>
              )
            }
          >
            <Card className="p-4">
              {asAdmin && editingProfile && p.userId ? (
                <ProfileForm
                  fields={p.profile.fields}
                  initial={values}
                  userId={p.userId}
                  idPrefix="user-profile"
                  onDone={() => setEditingProfile(false)}
                  onSaved={reload}
                />
              ) : (
                <ProfileSummary fields={p.profile.fields} values={values} />
              )}
            </Card>
          </PersonSection>

          <PersonSection
            title="Vessels"
            action={
              !asAdmin && (
                <Link to="/account/vessels" className="text-sm hover:underline" style={{ color: brand }}>
                  Manage
                </Link>
              )
            }
          >
            {p.vessels.length === 0 ? (
              <Card className="p-4 text-sm text-slate-500">No vessels.</Card>
            ) : (
              <div className="space-y-3">
                {p.vessels.map((v) => (
                  <VesselCard
                    key={v.id}
                    v={v}
                    mode={asAdmin ? "admin" : "personal"}
                    onHeroChanged={asAdmin ? undefined : reload}
                    insurance={v.insurancePolicyId ? p.policies.find((pol) => pol.id === v.insurancePolicyId) ?? undefined : null}
                  />
                ))}
              </div>
            )}
          </PersonSection>

          <PersonSection
            title="Insurance policies"
            action={
              !asAdmin && (
                <Link to="/account/insurance" className="text-sm hover:underline" style={{ color: brand }}>
                  Manage
                </Link>
              )
            }
          >
            {p.policies.length === 0 ? (
              <Card className="p-4 text-sm text-slate-500">No insurance policies.</Card>
            ) : (
              <div className="space-y-3">
                {p.policies.map((pol) => (
                  <InsuranceCard key={pol.id} ins={pol} mode={mode} />
                ))}
              </div>
            )}
          </PersonSection>
        </div>
      </div>
      {asAdmin && <div className="mt-6"><Logbook key={id} scope={{ kind: "person", id }} /></div>}
      {confirmBlock && a && (
        <BlockPersonDialog
          name={p.name}
          onClose={() => setConfirmBlock(false)}
          onConfirm={() => { setConfirmBlock(false); void setStatus("deactivate"); }}
        />
      )}
    </PageShell>
  );
}

// WaitlistRowNote shows the authoritative position on offered cards (waitlisted cards state it
// in Next) and the waiting-since date when recorded. Missing historical dates stay omitted.
function WaitlistRowNote({ record: r }: { record: HMRecord }) {
  if (r.statusKind !== "application" || (r.status !== "waitlisted" && r.status !== "offered")) {
    return null;
  }
  const rank = r.status === "offered" ? waitlistRank(r.waitlistPosition, r.waitlistSize) : null;
  const since = formatWaitingSince(r.waitlistedAt);
  if (!rank && !since) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
      {rank && <span>Waitlist {rank}</span>}
      {rank && since && <span aria-hidden="true">·</span>}
      {since && (
        <span>
          Waiting since <time dateTime={r.waitlistedAt ?? undefined}>{since}</time>
        </span>
      )}
    </div>
  );
}

// YearField is a small four-digit year box. Anything shorter than four digits keeps every year,
// so the list does not jump while the person is still typing.
function YearField({ label, value, onChange }: { label: string; value: string; onChange: (y: string) => void }) {
  return (
    <label className="text-xs text-slate-500">
      <span className="block">{label}</span>
      <input
        inputMode="numeric"
        maxLength={4}
        placeholder="YYYY"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
        className="w-20 rounded-sm border border-slate-300 px-2 py-1 text-sm text-slate-800"
      />
    </label>
  );
}
