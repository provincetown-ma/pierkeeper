import { useState } from "react";
import { Link } from "react-router-dom";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { useBrand } from "../auth/ui";
import { formatDay } from "../lib/format";
import { VesselAvatar } from "../vessels/VesselAvatar";
import { ProfilePhotoPicker } from "../vessels/ProfilePhotoPicker";
import { vesselPagePath, type VesselMode } from "../vessels/photoUrl";
import { InsuranceSummary, type InsuranceLike } from "./InsuranceSummary";
import { formatValue, humanizeKey } from "./display";

// The fields every vessel shape shares (a person's vessel, and the vessel on a permit record).
export type VesselLike = {
  id: string;
  name: string;
  typeName: string;
  lengthFt: number;
  commercial: boolean;
  fieldValues?: Record<string, unknown> | null;
  heroPhotoId?: string | null;
  removedAt?: string | null;
};

// The registration and town-permit numbers, when the vessel has them.
function vesselRef(v: VesselLike): string | null {
  const fv = (v.fieldValues ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof fv.registration_number === "string" && fv.registration_number) parts.push(`Reg ${fv.registration_number}`);
  if (typeof fv.town_permit_number === "string" && fv.town_permit_number) parts.push(`Town permit ${fv.town_permit_number}`);
  return parts.length ? parts.join(" · ") : null;
}

// VesselCard is one vessel as a card that opens to its full detail and its insurance.
// `insurance` undefined = not known yet (still loading); null = no policy linked.
// `mode` picks the area its links open in (convention #20): the vessel page of the viewer.
export function VesselCard({
  v,
  insurance,
  mode,
  defaultOpen = false,
  onHeroChanged,
}: {
  v: VesselLike;
  insurance: InsuranceLike | null | undefined;
  mode: VesselMode;
  defaultOpen?: boolean;
  /** Personal area only: the owner may set the profile photo from the card. */
  onHeroChanged?: (heroPhotoId: string) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const brand = useBrand();
  const ref = vesselRef(v);
  const entries = Object.entries(v.fieldValues ?? {});
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        {mode === "personal" && onHeroChanged ? (
          <ProfilePhotoPicker vessel={v} size="md" onChanged={onHeroChanged} />
        ) : (
          <VesselAvatar vessel={v} mode={mode} size="md" />
        )}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
        >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-800 truncate">{v.name}</span>
            {v.commercial && (
              <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                commercial
              </span>
            )}
            {v.removedAt && (
              <span className="inline-flex items-center rounded-full bg-slate-200 text-slate-700 text-xs font-medium px-2 py-0.5">
                Removed
              </span>
            )}
          </div>
          {ref && <div className="mt-1 text-xs text-slate-400">{ref}</div>}
          {insurance === null ? (
            <div className="mt-1 text-xs text-slate-300">No insurance</div>
          ) : (
            insurance && <div className="mt-1 text-xs text-slate-500">Insurance: {insurance.insuredName}</div>
          )}
        </div>
        <div className="shrink-0 text-right text-sm">
          <div className="text-slate-700">{v.typeName}</div>
          <div className="text-slate-400">{v.lengthFt} ft</div>
          <div className="mt-1 text-xs text-slate-400">{open ? "Hide details ▲" : "View details ▼"}</div>
        </div>
        </button>
      </div>

      {open && (
        <div className="mt-3 border-t border-slate-100 pt-3 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <Link to={vesselPagePath(mode, v.id)} className="text-sm hover:underline" style={{ color: brand }}>
              Open →
            </Link>
            {v.removedAt && <span className="text-xs text-slate-500">Removed by the owner on {formatDay(v.removedAt)}</span>}
          </div>
          <dl className="space-y-1.5">
            <DetailRow label="Type" value={v.typeName} />
            <DetailRow label="Length" value={`${v.lengthFt} ft`} />
            <DetailRow label="Commercial" value={v.commercial ? "Yes" : "No"} />
            {entries.map(([k, val]) => (
              <DetailRow key={k} label={humanizeKey(k)} value={formatValue(val)} />
            ))}
          </dl>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">Insurance</div>
            {insurance ? (
              <div className="mt-1.5">
                <InsuranceSummary ins={insurance} mode={mode} />
              </div>
            ) : (
              <div className="mt-1 text-sm text-slate-400">No insurance policy linked.</div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
