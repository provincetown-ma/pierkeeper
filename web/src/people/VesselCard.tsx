import { useState } from "react";
import { Link } from "react-router";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { formatDay } from "../lib/format";
import { StateGlyph } from "../tideline/StateGlyph";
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
          className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
        >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-tideline-abyss truncate">{v.name}</span>
            {v.commercial && (
              <span className="inline-flex items-center rounded-full border border-tideline-line bg-tideline-fog px-2 py-0.5">
                <StateGlyph state="open" label="commercial" size="sm" />
              </span>
            )}
            {v.removedAt && (
              <span className="inline-flex items-center rounded-full border border-tideline-line bg-tideline-fog px-2 py-0.5">
                <StateGlyph state="in_grace" label="Removed" size="sm" />
              </span>
            )}
          </div>
          {ref && <div className="mt-1 tideline-mono text-xs text-tideline-muted">{ref}</div>}
          {insurance === null ? (
            <div className="mt-1">
              <StateGlyph state="open" label="No insurance" size="sm" />
            </div>
          ) : (
            insurance && <div className="mt-1 text-xs text-tideline-slate">Insurance: {insurance.insuredName}</div>
          )}
        </div>
        <div className="shrink-0 text-right text-sm">
          <div className="text-tideline-abyss">{v.typeName}</div>
          <div className="tideline-tabular text-tideline-muted">{v.lengthFt} ft</div>
          <div className="mt-1 text-xs text-tideline-muted">{open ? "Hide details ▲" : "View details ▼"}</div>
        </div>
        </button>
      </div>

      {open && (
        <div className="mt-3 border-t border-tideline-line pt-3 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <Link
              to={vesselPagePath(mode, v.id)}
              className="inline-flex min-h-11 items-center rounded-xs text-sm font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-0"
            >
              Open →
            </Link>
            {v.removedAt && <span className="tideline-tabular text-xs text-tideline-slate">Removed by the owner on {formatDay(v.removedAt)}</span>}
          </div>
          <dl className="space-y-1.5 [&_dd]:font-medium [&_dd]:text-tideline-abyss [&_dt]:text-tideline-muted">
            <DetailRow label="Type" value={v.typeName} />
            <DetailRow label="Length" value={<span className="tideline-tabular">{v.lengthFt} ft</span>} />
            <DetailRow label="Commercial" value={v.commercial ? "Yes" : "No"} />
            {entries.map(([k, val]) => (
              <DetailRow key={k} label={humanizeKey(k)} value={formatValue(val)} />
            ))}
          </dl>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-tideline-muted">Insurance</div>
            {insurance ? (
              <div className="mt-1.5">
                <InsuranceSummary ins={insurance} mode={mode} />
              </div>
            ) : (
              <div className="mt-1 text-sm text-tideline-muted">No insurance policy linked.</div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
