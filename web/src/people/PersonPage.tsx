import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import type { components } from "@harbor/core";
import { Logbook } from "../activity/Logbook";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { buildRecords, type HMRecord } from "../lib/records";
import { myApplicationRecord, myPermitRecord } from "../lib/myRecords";
import { formatWaitingSince, waitlistRank } from "../lib/queueLane";
import { RecordCard } from "../ui/RecordCard";
import { InvoiceRow } from "../invoice/InvoiceRow";
import { ProfileSummary } from "./ProfileSummary";
import { ProfileForm } from "./ProfileForm";
import { VesselCard } from "./VesselCard";
import { PersonAvatar, personPhotoUrl } from "./PersonAvatar";
import { PersonPhotoPicker } from "./PersonPhotoPicker";
import { InsuranceCard } from "./InsuranceSummary";
import type { WaitlistStanding } from "./PersonHeader";
import { Tabs } from "../ui/Tabs";
import { can, PERMISSION_RECORD_SALES, PERMISSION_SEND_MESSAGES } from "../auth/permissions";
import { CustomerAccountSection, MyAccountSection } from "../sales/AccountSections";
import { MemberPermissionsSection } from "./MemberPermissions";
import { PersonContactSection } from "./PersonContactSection";
import AddEmailForm from "./AddEmailForm";
import { personLabel } from "./display";
import { formatPhone } from "../lib/phone";
import { BlockPersonDialog } from "./BlockPersonDialog";
import {
  invoiceInDates,
  invoiceInTab,
  recordInYear,
  recordTabs,
  yearRange,
  type InvoiceTab,
  type RecordTab,
} from "../lib/personFilters";
import { DetailsCard, DetailsLayout } from "../tideline/DetailsLayout";
import {
  FactsBox,
  type FactsBoxContact,
  type FactsBoxFact,
  type FactsBoxStatusItem,
} from "../tideline/FactsBox";
import {
  StateBannerGroup,
  resolveMunicipalityLabel,
  useDetailsCapabilities,
  type StateBannerItem,
} from "../tideline/StateBanner";
import { StateGlyph, type TidelineState } from "../tideline/StateGlyph";
import { TIDELINE_COLORS } from "../tideline/tokens";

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

const PRIMARY_BTN_CLASS =
  "inline-flex min-h-10 items-center justify-center rounded-lg bg-tideline-magenta px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none";

const SECONDARY_BTN_CLASS =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3 py-2 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none";

const LINK_ACTION_CLASS =
  "text-xs font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta rounded-xs motion-reduce:transition-none";

const INVOICE_STATE_MAP: Record<Invoice["status"], { state: TidelineState; label: string; needsAction: boolean }> = {
  open: { state: "lapses_soon", label: "Open", needsAction: true },
  paid: { state: "held", label: "Paid", needsAction: false },
  void: { state: "open", label: "Void", needsAction: false },
  refunded: { state: "in_grace", label: "Refunded", needsAction: false },
};

// PersonPage is THE page for one person, in two contexts; the URL decides which (convention #20):
//   personal (/account)            — the signed-in person's own account: their permits and
//                                    applications, invoices, profile, vessels and insurance, with
//                                    links to the pages that edit and pay them.
//   admin    (/console/users/:id)  — the same person as the harbormaster sees them, plus the
//                                    admin-only detail: role, account status and verification,
//                                    deactivate/reactivate, the profile edited in place, the
//                                    invoice actions, and admin links on every record.
// The sections render once here; the mode decides only what is added and where links go.
export default function PersonPage({ mode }: { mode: "personal" | "admin" }) {
  const asAdmin = mode === "admin";
  const { id = "" } = useParams();
  const flash = useFlash();
  const { me } = useAuth();
  const capabilities = useDetailsCapabilities();
  const municipalityLabel = resolveMunicipalityLabel(capabilities);
  const [person, setPerson] = useState<Person | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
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
    setLoadError(false);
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
      const records = buildRecords(apps.data ?? [], permits.data ?? []).map((r) => ({
        record: r,
        needsAction: r.lane === "action",
      }));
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
    load().catch(() => {
      setLoadError(true);
      flash.error("This page could not load. Check your connection and reload the page.");
    });
  }, [load, flash]);

  useEffect(() => {
    reload();
  }, [reload]);

  const [confirmBlock, setConfirmBlock] = useState(false);
  async function setStatus(action: "deactivate" | "reactivate") {
    const path = { params: { path: { id } } };
    await apiCall(
      () =>
        action === "deactivate"
          ? api.POST("/admin/users/{id}/deactivate", path)
          : api.POST("/admin/users/{id}/reactivate", path),
      { flash, success: action === "deactivate" ? "Blocked in your towns." : "Unblocked.", onSuccess: reload },
    );
  }

  const back = asAdmin ? { to: "/console/users", label: "People" } : undefined;
  const overviewLabel = asAdmin ? "Person overview" : "My account";

  if (notFound) {
    return (
      <DetailsLayout
        backLink={back}
        factsBox={
          <FactsBox
            ariaLabel={overviewLabel}
            status="empty"
            title="Person not found"
            emptyMessage="We could not find that person."
          />
        }
      />
    );
  }
  if (loadError && !person) {
    return (
      <DetailsLayout
        backLink={back}
        factsBox={
          <FactsBox
            ariaLabel={overviewLabel}
            status="error"
            title={asAdmin ? "Person" : "My account"}
            errorMessage={asAdmin ? "Person details could not be loaded." : "Account details could not be loaded."}
            retryLabel="Try again"
            onRetry={reload}
          />
        }
      />
    );
  }
  if (!person) {
    return (
      <DetailsLayout
        backLink={back}
        factsBox={
          <FactsBox
            ariaLabel={overviewLabel}
            status="loading"
            title={asAdmin ? "Person" : "My account"}
            loadingMessage="Loading…"
          />
        }
      />
    );
  }

  const p = person;
  const values = (p.profile.values ?? {}) as Record<string, unknown>;
  const openInvoices = p.invoices.filter((i) => i.status === "open" && i.balanceCents > 0);
  const balanceCents = openInvoices.reduce((n, i) => n + i.balanceCents, 0);
  const activePermits = p.records.filter((r) => r.record.statusKind === "permit" && r.record.status === "active").length;
  const inProgress = p.records.filter(
    (r) => r.record.statusKind === "application" && !DONE_APPS.has(r.record.status),
  ).length;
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
  const INVOICE_EMPTY: Record<InvoiceTab, string> = {
    due: "Nothing is due.",
    paid: "No paid invoices.",
    all: "No invoices.",
  };
  const a = p.admin;

  const handleUpdatedAdminUser = (u: AdminUser) =>
    setPerson((cur) => (cur ? { ...cur, admin: u, name: personLabel(u), email: u.email || formatPhone(u.phone) } : cur));

  const banners: StateBannerItem[] = [];
  if (a && !a.email) {
    banners.push({
      id: "no-account",
      tone: "action",
      glyphState: "open",
      glyphLabel: "No account",
      role: "note",
      ariaLabel: "No account",
      title: `${p.name} has no account yet.`,
      description: a.contactLockedReason ? (
        <p>{a.contactLockedReason}</p>
      ) : (
        <div className="space-y-3">
          <p>Add an email address so this person can sign in, view permits, and pay online.</p>
          <AddEmailForm userId={a.id} idPrefix="banner-add-email" embedded tideline onAdded={handleUpdatedAdminUser} />
        </div>
      ),
    });
  }
  if (a && a.status !== "active") {
    banners.push({
      id: "blocked-account",
      tone: "alert",
      role: "note",
      ariaLabel: "Blocked account",
      title: `Blocked in ${municipalityLabel}.`,
      description: `${p.name} cannot apply, pay online, or send messages while access is suspended.`,
      actions: [
        {
          label: "Unblock",
          variant: "primary",
          onClick: () => void setStatus("reactivate"),
        },
      ],
    });
  }

  const contacts: FactsBoxContact[] = [];
  const contactEmail = a ? a.email : me?.email;
  if (contactEmail) {
    contacts.push({
      key: "email",
      text: contactEmail,
      kind: "email",
      href: `mailto:${contactEmail}`,
    });
  }
  if (a?.phone) {
    contacts.push({
      key: "phone",
      text: formatPhone(a.phone),
      kind: "phone",
      href: `tel:${a.phone}`,
    });
  }

  const facts: FactsBoxFact[] = [
    { key: "active-permits", label: "Active permits", value: String(activePermits), tabular: true },
    { key: "in-progress", label: "In progress", value: String(inProgress), tabular: true },
    {
      key: "balance-due",
      label: "Balance due",
      value: (
        <span className={balanceCents > 0 ? "font-semibold text-tideline-magenta" : undefined}>
          {money(balanceCents)}
        </span>
      ),
      tabular: true,
    },
  ];

  const statusGlyphs: FactsBoxStatusItem[] = [];
  if (a) {
    statusGlyphs.push({
      key: "account-status",
      state: a.status === "active" ? "held" : "asked_for",
      label: a.status === "active" ? "Active account" : "Blocked",
    });
    if (a.email) {
      statusGlyphs.push({
        key: "email-status",
        state: a.emailVerified ? "held" : "asked_for",
        label: a.emailVerified ? "Email verified" : "Email not verified",
      });
    } else {
      statusGlyphs.push({
        key: "email-status",
        state: "open",
        label: "No sign-in yet",
      });
    }
  }
  statusGlyphs.push({
    key: "balance-status",
    state: balanceCents > 0 ? "lapses_soon" : "held",
    label: balanceCents > 0 ? `${money(balanceCents)} due` : "$0.00 due",
  });

  const headerActions = a ? (
    a.status === "active" ? (
      <>
        <Link to={`/console/issue?customer=${a.id}`} className={PRIMARY_BTN_CLASS}>
          Issue a permit
        </Link>
        {can(me, PERMISSION_RECORD_SALES) && (
          <Link to={`/console/sell?customer=${a.id}`} className={SECONDARY_BTN_CLASS}>
            Sell
          </Link>
        )}
        {can(me, PERMISSION_SEND_MESSAGES) && (
          <Link to={`/console/messages/new?to=${a.id}`} className={SECONDARY_BTN_CLASS}>
            Send a message
          </Link>
        )}
        <button type="button" onClick={() => setConfirmBlock(true)} className={SECONDARY_BTN_CLASS}>
          Block in my towns
        </button>
      </>
    ) : undefined
  ) : (
    <Link to="/account/profile" className={SECONDARY_BTN_CLASS}>
      Edit my profile
    </Link>
  );

  const viewerRoleLabel = asAdmin ? (capabilities.isSupportView ? "Superuser" : "Admin") : "Customer";

  return (
    <DetailsLayout
      backLink={back}
      banner={
        <StateBannerGroup
          items={banners}
          includeSupportBanner={asAdmin}
          checkedFeatures={["messaging", "permits", "waitlists"]}
          capabilities={capabilities}
        />
      }
      factsBox={
        <FactsBox
          ariaLabel={overviewLabel}
          title={p.name || (asAdmin ? "Person" : "My account")}
          subtitle={a ? (a.role === "admin" ? "Admin" : "Customer") : "My account"}
          photo={
            <div className="w-fit">
              {asAdmin ? (
                <PersonAvatar
                  name={p.name}
                  photoUrl={personPhotoUrl("admin", id, a?.photoUpdatedAt)}
                  brand={TIDELINE_COLORS.abyss}
                  size="md"
                />
              ) : (
                <PersonPhotoPicker size="md" />
              )}
            </div>
          }
          contacts={contacts}
          facts={facts}
          statusGlyphs={statusGlyphs}
          headerActions={headerActions}
          summarySlot={
            waitlists.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 pt-1" aria-label="Waitlist positions">
                <span className="text-xs font-medium uppercase tracking-wide text-tideline-muted">Waitlists</span>
                {waitlists.map((w) => {
                  const rank = waitlistRank(w.position, w.size);
                  const offered = w.status === "offered";
                  return (
                    <Link
                      key={w.key}
                      to={w.href}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium tideline-tabular transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta ${
                        offered
                          ? "border-tideline-magenta/40 bg-tideline-paper text-tideline-magenta"
                          : "border-tideline-line bg-tideline-paper text-tideline-abyss"
                      }`}
                    >
                      <StateGlyph
                        state={offered ? "offered" : "open"}
                        label={w.permitTypeName}
                        size="sm"
                        className="min-w-0 truncate"
                      />
                      {rank && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0 font-semibold tideline-mono">{rank}</span>
                        </>
                      )}
                      {offered && <span className="shrink-0">· Offered</span>}
                    </Link>
                  );
                })}
              </div>
            ) : undefined
          }
        />
      }
      left={
        <>
          {a && <PersonContactSection user={a} onChange={handleUpdatedAdminUser} />}
          {a?.role === "admin" && <MemberPermissionsSection userId={a.id} />}
          <DetailsCard
            title="Profile"
            action={
              asAdmin ? (
                !editingProfile &&
                p.profile.fields.length > 0 && (
                  <button type="button" onClick={() => setEditingProfile(true)} className={LINK_ACTION_CLASS}>
                    Edit profile
                  </button>
                )
              ) : (
                <Link to="/account/profile" className={LINK_ACTION_CLASS}>
                  Edit
                </Link>
              )
            }
          >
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
          </DetailsCard>

          <DetailsCard
            title="Vessels"
            status={p.vessels.length === 0 ? "empty" : "ready"}
            emptyMessage="No vessels."
            action={
              !asAdmin && (
                <Link to="/account/vessels" className={LINK_ACTION_CLASS}>
                  Manage
                </Link>
              )
            }
          >
            <div className="space-y-3">
              {p.vessels.map((v) => (
                <VesselCard
                  key={v.id}
                  v={v}
                  mode={asAdmin ? "admin" : "personal"}
                  onHeroChanged={asAdmin ? undefined : reload}
                  insurance={
                    v.insurancePolicyId ? (p.policies.find((pol) => pol.id === v.insurancePolicyId) ?? undefined) : null
                  }
                />
              ))}
            </div>
          </DetailsCard>

          <DetailsCard
            title="Insurance policies"
            status={p.policies.length === 0 ? "empty" : "ready"}
            emptyMessage="No insurance policies."
            action={
              !asAdmin && (
                <Link to="/account/insurance" className={LINK_ACTION_CLASS}>
                  Manage
                </Link>
              )
            }
          >
            <div className="space-y-3">
              {p.policies.map((pol) => (
                <InsuranceCard key={pol.id} ins={pol} mode={mode} />
              ))}
            </div>
          </DetailsCard>
        </>
      }
      right={
        <>
          <DetailsCard
            title="Permits & applications"
            action={
              !asAdmin && (
                <Link to="/applications" className={PRIMARY_BTN_CLASS}>
                  Pay or reply in My permits →
                </Link>
              )
            }
          >
            {records.length === 0 ? (
              <p className="text-sm text-tideline-slate">
                {asAdmin ? (
                  "No permits or applications."
                ) : (
                  <>
                    No permits or applications yet.{" "}
                    <Link to="/apply" className={LINK_ACTION_CLASS}>
                      Apply for a permit →
                    </Link>
                  </>
                )}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <Tabs
                    label="Permits and applications"
                    brand={TIDELINE_COLORS.magenta}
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
                  <p className="mt-3 text-sm text-tideline-slate">
                    {/^\d{4}$/.test(recordYear) ? `Nothing here for ${recordYear}.` : RECORD_EMPTY[rTab]}
                  </p>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {shownRecords.map(({ record, needsAction }) => (
                      // The reader already knows whose page this is, so every card leads with the type.
                      <RecordCard
                        key={record.key}
                        record={record}
                        brand={TIDELINE_COLORS.magenta}
                        mode="personal"
                        needsAction={needsAction}
                      >
                        <WaitlistRowNote record={record} />
                      </RecordCard>
                    ))}
                  </ul>
                )}
              </>
            )}
          </DetailsCard>

          <DetailsCard
            title="Invoices"
            status={p.invoices.length === 0 ? "empty" : "ready"}
            emptyMessage="No invoices."
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <Tabs
                label="Invoices"
                brand={TIDELINE_COLORS.magenta}
                value={iTab}
                onChange={setInvoiceTab}
                tabs={[
                  { key: "due", label: "Due", count: dueCount },
                  { key: "paid", label: "Paid", count: datedInvoices.filter((i) => invoiceInTab(i, "paid")).length },
                  { key: "all", label: "All", count: datedInvoices.length },
                ]}
              />
              {/* Issued between two dates, both inclusive; either may be left empty. */}
              <div className="flex flex-wrap items-end gap-2 text-xs text-tideline-slate">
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
                  <input
                    type="date"
                    value={from}
                    onChange={(e) => {
                      setFrom(e.target.value);
                      setInvoiceYear("");
                    }}
                    className="tideline-tabular rounded-sm border border-tideline-line bg-tideline-paper px-2 py-1 text-sm text-tideline-abyss"
                  />
                </label>
                <label>
                  <span className="block">to</span>
                  <input
                    type="date"
                    value={to}
                    onChange={(e) => {
                      setTo(e.target.value);
                      setInvoiceYear("");
                    }}
                    className="tideline-tabular rounded-sm border border-tideline-line bg-tideline-paper px-2 py-1 text-sm text-tideline-abyss"
                  />
                </label>
                {(from || to) && (
                  <button
                    type="button"
                    className="pb-1 underline"
                    onClick={() => {
                      setFrom("");
                      setTo("");
                      setInvoiceYear("");
                    }}
                  >
                    Clear dates
                  </button>
                )}
              </div>
            </div>
            {shownInvoices.length === 0 ? (
              <p className="mt-3 text-sm text-tideline-slate">
                {from || to ? "No invoices in these dates." : INVOICE_EMPTY[iTab]}
              </p>
            ) : asAdmin ? (
              <ul className="mt-3 space-y-2">
                {shownInvoices.map((inv) => (
                  <InvoiceRow key={inv.id} invoice={inv} onChange={load} />
                ))}
              </ul>
            ) : (
              <ul className="mt-3 divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper">
                {shownInvoices.map((inv) => {
                  const invState = INVOICE_STATE_MAP[inv.status] ?? INVOICE_STATE_MAP.open;
                  return (
                    <li key={inv.id}>
                      <Link
                        to={`/invoices/${inv.id}`}
                        className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-tideline-fog motion-reduce:transition-none"
                      >
                        <span className="min-w-0">
                          <span className="block tideline-mono text-sm font-medium text-tideline-abyss">
                            Invoice {inv.reference}
                          </span>
                          <span className="block tideline-tabular text-xs text-tideline-muted">
                            Issued {new Date(inv.issuedAt).toLocaleDateString()}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-3 text-sm">
                          {inv.balanceCents > 0 && (
                            <span className="tideline-tabular font-medium text-tideline-magenta">
                              {money(inv.balanceCents)} due
                            </span>
                          )}
                          <span className="tideline-tabular text-tideline-abyss">{money(inv.totalCents)}</span>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 ${
                              invState.needsAction
                                ? "border-tideline-magenta/30 bg-tideline-magenta/10"
                                : "border-tideline-line bg-tideline-fog"
                            }`}
                          >
                            <StateGlyph state={invState.state} label={invState.label} size="sm" />
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </DetailsCard>

          {a ? <CustomerAccountSection userId={a.id} onBilled={reload} /> : !asAdmin && <MyAccountSection />}

          {asAdmin && <Logbook key={id} scope={{ kind: "person", id }} />}
        </>
      }
    >
      <footer
        aria-label="Viewer role"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-tideline-line bg-tideline-paper px-4 py-2.5 text-xs text-tideline-slate"
      >
        <span>
          Seen as <strong className="font-semibold text-tideline-abyss">{viewerRoleLabel}</strong> ·{" "}
          <span>{municipalityLabel}</span>
        </span>
      </footer>

      {confirmBlock && a && (
        <BlockPersonDialog
          name={p.name}
          onClose={() => setConfirmBlock(false)}
          onConfirm={() => {
            setConfirmBlock(false);
            void setStatus("deactivate");
          }}
        />
      )}
    </DetailsLayout>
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
    <div className="mt-1 tideline-tabular text-xs text-tideline-muted">
      {rank && <span>Waitlist {rank}</span>}
      {rank && since && <span aria-hidden="true"> · </span>}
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
    <label className="text-xs text-tideline-slate">
      <span className="block">{label}</span>
      <input
        inputMode="numeric"
        maxLength={4}
        placeholder="YYYY"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
        className="tideline-tabular w-20 rounded-sm border border-tideline-line bg-tideline-paper px-2 py-1 text-sm text-tideline-abyss"
      />
    </label>
  );
}
