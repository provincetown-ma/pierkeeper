import { Link, useParams, useSearchParams } from "react-router-dom";
import { usePageTitle } from "../usePageTitle";
import { useBrand } from "../auth/ui";
import { useAuth } from "../auth/AuthProvider";
import { PageShell } from "../ui/PageShell";
import { usePermitChoice } from "../permitform/usePermitChoice";
import { ApplyQuickForm } from "../permitform/ApplyQuickForm";

// Apply is the person's apply page: the same quick form as the harbor map's side box, in full.
// /apply/:slug opens with that permit chosen (the builder's shareable link); ?unit= also
// chooses a spot of an inventory permit.
export default function Apply() {
  const brand = useBrand();
  const { me, loading } = useAuth();
  const { slug } = useParams();
  const [params] = useSearchParams();
  // /apply/{slug}?unit={id} (from What's available) opens with that spot chosen.
  const c = usePermitChoice({ mode: "personal", loggedIn: !!me, presetSlug: slug, initialUnitId: params.get("unit") });
  usePageTitle(slug && c.type ? c.type.name : "Apply for a permit");
  const unknownSlug = !!slug && c.loaded && !c.types.some((t) => t.slug === slug);

  return (
    <PageShell
      title="Apply for a permit"
      subtitle="Choose a permit, tell us where and for which boat, and send it. The harbormaster reviews every application and emails you as it moves along."
    >
      {unknownSlug && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          That permit isn't available. Choose another below, or{" "}
          <Link to="/apply" className="underline" style={{ color: brand }}>see all permits</Link>.
        </p>
      )}
      {loading ? <p className="text-sm text-slate-400">Loading…</p> : <ApplyQuickForm key={me?.email ?? "anon"} c={c} brand={brand} loggedIn={!!me} authReady={!loading} />}
    </PageShell>
  );
}
