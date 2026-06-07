import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useAuth } from "../auth/AuthProvider";

type FieldType = "text" | "number" | "date" | "select" | "boolean";
type Field = { id?: string; label: string; type: FieldType; required?: boolean; options?: string[] };
type Spot = { id: string; label: string };
type PermitType = {
  id: string;
  name: string;
  slug: string;
  description?: string;
  priceCents: number;
  billingPeriod: string;
  spatialMode: string; // none | area | spots | mooring
  state: "open" | "waitlist" | "closed";
  available?: number | null;
  soldOut: boolean;
  fields: Field[];
  spots: Spot[];
};

const PERIOD_LABELS: Record<string, string> = {
  one_time: "one-time",
  daily: "per day",
  weekly: "per week",
  monthly: "per month",
  seasonal: "per season",
  annual: "per year",
};
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const periodLabel = (p: string) => PERIOD_LABELS[p] ?? p;

export default function Apply() {
  const brand = useBrand();
  const navigate = useNavigate();
  const { me } = useAuth();
  const { slug } = useParams();

  const [types, setTypes] = useState<PermitType[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Title reflects the deep-linked type's name when one is open, else the generic page.
  const openType = types.find((t) => t.id === openId);
  usePageTitle(slug && openType ? openType.name : "Apply for a permit");

  // Deep link: /apply/:slug fetches just that type and opens it (mooring → map handoff).
  useEffect(() => {
    if (slug) {
      setLoading(true);
      setNotFound(false);
      void api
        .GET("/apply/permit-types/by-slug/{slug}", { params: { path: { slug } } })
        .then(({ data, response }) => {
          if (response.status === 200 && data) {
            const t = data as PermitType;
            if (t.spatialMode === "mooring") {
              navigate("/", { state: { apply: true }, replace: true });
              return;
            }
            setTypes([t]);
            setOpenId(t.id);
          } else {
            setNotFound(true);
          }
          setLoading(false);
        });
      return;
    }
    // All-types list (base /apply). Reset the deep-link not-found state so navigating
    // back from a bad /apply/:slug shows the list instead of staying on the error.
    setLoading(true);
    setNotFound(false);
    void api.GET("/apply/permit-types").then(({ data }) => {
      setTypes((data as PermitType[]) ?? []);
      setLoading(false);
    });
  }, [slug, navigate]);

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-2xl mx-auto">
        <Link to={slug ? "/apply" : "/"} className="text-sm text-slate-400 hover:text-slate-600">
          {slug ? "← All permit types" : "← Back to map"}
        </Link>
        <h1 className="text-2xl font-bold mt-2 mb-1" style={{ color: brand }}>Apply for a permit</h1>
        <p className="text-sm text-slate-500 mb-6">
          Choose what you'd like to apply for. The harbormaster reviews every application and
          will email you as it progresses.
        </p>

        {loading ? (
          <p className="text-slate-400 text-sm">Loading…</p>
        ) : notFound ? (
          <p className="text-slate-400 text-sm">
            That permit type isn't available.{" "}
            <Link to="/apply" className="underline" style={{ color: brand }}>See all permit types</Link>.
          </p>
        ) : types.length === 0 ? (
          <p className="text-slate-400 text-sm">This municipality has no permit types available yet.</p>
        ) : (
          <ul className="space-y-4">
            {types.map((t) => (
              <li key={t.id} className="rounded-xl border bg-white">
                <div className="flex items-start justify-between gap-4 p-5">
                  <div>
                    <div className="font-semibold text-slate-800">
                      <Link to={`/apply/${t.slug}`} className="hover:underline">{t.name}</Link>{" "}
                      <span className="font-normal text-slate-500">
                        · {money(t.priceCents)} {periodLabel(t.billingPeriod)}
                      </span>
                    </div>
                    {t.description && <p className="text-sm text-slate-500 mt-1">{t.description}</p>}
                    {t.state === "open" && typeof t.available === "number" && (
                      <p className="text-xs text-slate-400 mt-1">{t.available} available</p>
                    )}
                    {t.state === "waitlist" && (
                      <p className="text-xs text-amber-700 mt-1">
                        Full — you can join the waitlist and we'll notify you when a spot opens.
                      </p>
                    )}
                  </div>
                  {t.state === "closed" ? (
                    <span className="shrink-0 rounded-lg px-4 py-2 text-sm font-medium bg-slate-100 text-slate-400">
                      Sold out
                    </span>
                  ) : (
                    <button
                      onClick={() =>
                        t.spatialMode === "mooring"
                          ? navigate("/", { state: { apply: true } })
                          : setOpenId(openId === t.id ? null : t.id)
                      }
                      className="shrink-0 rounded-lg px-4 py-2 text-white text-sm font-medium"
                      style={{ background: brand }}
                    >
                      {t.spatialMode === "mooring"
                        ? "Apply on map"
                        : openId === t.id
                          ? "Close"
                          : t.state === "waitlist"
                            ? "Join the waitlist"
                            : "Apply"}
                    </button>
                  )}
                </div>
                {openId === t.id && t.state !== "closed" && t.spatialMode !== "mooring" && (
                  <ApplyForm type={t} brand={brand} loggedIn={!!me} waitlist={t.state === "waitlist"} />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

function ApplyForm({
  type,
  brand,
  loggedIn,
  waitlist,
}: {
  type: PermitType;
  brand: string;
  loggedIn: boolean;
  waitlist: boolean;
}) {
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [spotId, setSpotId] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const set = (id: string, v: string | boolean) => setValues((s) => ({ ...s, [id]: v }));

  // Fields without an id can't be answered (they're keyed by id on submit); skip them.
  const fields = useMemo(() => type.fields.filter((f) => f.id), [type.fields]);

  const requiredFilled = fields
    .filter((f) => f.required && f.type !== "boolean")
    .every((f) => {
      const v = values[f.id!];
      return typeof v === "string" && v.trim() !== "";
    });
  const spotOk = type.spatialMode !== "spots" || spotId !== "";
  const emailOk = loggedIn || email.trim() !== "";
  const canSubmit = requiredFilled && spotOk && emailOk && !busy;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError("");

    const fieldValues: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.id!];
      if (f.type === "boolean") fieldValues[f.id!] = !!v;
      else if (v !== undefined && v !== "") fieldValues[f.id!] = f.type === "number" ? Number(v) : v;
    }

    const body: Record<string, unknown> = { permitTypeId: type.id, fieldValues };
    if (type.spatialMode === "spots") body.permitSpotId = spotId;
    if (!loggedIn) body.applicant = { email: email.trim() };

    const { response } = await api.POST("/applications", { body: body as never });
    setBusy(false);
    if (response.status === 200) setDone(true);
    else if (response.status === 409) setError("That spot is no longer available. Please pick another.");
    else if (response.status === 400) setError("Please check the required fields and try again.");
    else setError("Could not submit your application. Please try again.");
  }

  if (done) {
    return (
      <div className="border-t px-5 py-4 text-sm text-green-700">
        {waitlist
          ? "You're on the waitlist — we'll email you when a spot opens up."
          : "Application submitted — we'll email you as it's reviewed."}
        {!loggedIn && " Check your inbox for a confirmation link to claim your account."}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="border-t px-5 py-4 space-y-3 text-sm">
      {fields.map((f) => (
        <label key={f.id} className="block">
          <span className="block text-slate-600 mb-1">
            {f.label}
            {f.required && f.type !== "boolean" && <span className="text-red-500"> *</span>}
          </span>
          {f.type === "select" ? (
            <select
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
              value={(values[f.id!] as string) ?? ""}
              onChange={(e) => set(f.id!, e.target.value)}
            >
              <option value="">Select…</option>
              {(f.options ?? []).map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          ) : f.type === "boolean" ? (
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!values[f.id!]}
                onChange={(e) => set(f.id!, e.target.checked)}
              />
              <span className="text-slate-500">Yes</span>
            </span>
          ) : (
            <input
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
              type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
              value={(values[f.id!] as string) ?? ""}
              onChange={(e) => set(f.id!, e.target.value)}
            />
          )}
        </label>
      ))}

      {type.spatialMode === "spots" && (
        <label className="block">
          <span className="block text-slate-600 mb-1">
            Spot<span className="text-red-500"> *</span>
          </span>
          <select
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            value={spotId}
            onChange={(e) => setSpotId(e.target.value)}
          >
            <option value="">Select a spot…</option>
            {type.spots.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
          {type.spots.length === 0 && (
            <p className="text-xs text-amber-700 mt-1">No spots are currently available for this permit.</p>
          )}
        </label>
      )}

      {type.spatialMode === "area" && (
        <p className="text-xs text-slate-500">
          This permit covers a designated area set by the harbormaster — no location pick needed.
        </p>
      )}

      {!loggedIn && (
        <label className="block">
          <span className="block text-slate-600 mb-1">
            Email<span className="text-red-500"> *</span>
          </span>
          <input
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <span className="block text-xs text-slate-400 mt-1">
            We'll email you a link to confirm and track your application.
          </span>
        </label>
      )}

      {error && <div className="rounded bg-red-50 text-red-700 px-3 py-2">{error}</div>}

      <button
        disabled={!canSubmit}
        className="rounded-lg px-4 py-2 text-white font-medium disabled:opacity-50"
        style={{ background: brand }}
      >
        {busy ? "Submitting…" : waitlist ? "Join the waitlist" : "Submit application"}
      </button>
    </form>
  );
}
