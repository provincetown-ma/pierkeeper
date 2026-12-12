import { useState } from "react";
import type { components } from "@harbor/core";
import { ActivityRow } from "../activity/ActivityRow";
import type { ActivityItem, Filters } from "../activity/feedState";
import { formatDay } from "../lib/format";
import { Button } from "../ui/Button";
import { localDay, VesselTimelineEntry } from "./VesselTimeline";
import { filterVesselHistory, humanMessage, mergeVesselHistory, rowPhotos, type VesselHistoryRow } from "./vesselHistoryRows";
import type { VesselMode } from "./photoUrl";
import type { PhotoPaginationState } from "./VesselPhotos";

export function VesselHistory({ entries, photos, activities = [], filters, mode, vesselId, ownerMemberId, photoPagination, onOpenPhoto, onOpenArchivedPhotos }: {
  entries: components["schemas"]["TimelineEntry"][];
  photos: components["schemas"]["VesselPhoto"][];
  activities?: ActivityItem[];
  filters?: Filters;
  mode: VesselMode;
  vesselId: string;
  ownerMemberId?: string | null;
  photoPagination?: PhotoPaginationState;
  onOpenPhoto?: (photoId: string, invoker: HTMLElement) => void;
  onOpenArchivedPhotos?: (invoker: HTMLElement) => void;
}) {
  const [filter, setFilter] = useState<"all" | "photos" | "messages">("all");
  const rows = filterVesselHistory(mergeVesselHistory(entries, photos, activities), filters, ownerMemberId);
  const photoCount = new Set(rows.flatMap((r) => rowPhotos(r).map((p) => p.id))).size;
  const messageCount = rows.filter(humanMessage).length;
  const visible = rows.filter((r) => filter === "all" || (filter === "photos" ? rowPhotos(r).length > 0 : humanMessage(r)));
  const groups: { day: string; rows: VesselHistoryRow[] }[] = [];
  for (const row of visible) {
    const day = localDay(row.at);
    const last = groups.at(-1);
    if (last?.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Logbook entries">
        {(["all", "photos", "messages"] as const).map((value) => <button key={value} type="button" aria-pressed={filter === value}
          onClick={() => setFilter(value)} className={`rounded-lg border px-3 py-1.5 text-sm ${filter === value ? "bg-slate-800 text-white" : "bg-white text-slate-700"}`}>
          {value === "all" ? "All" : value === "photos" ? `Photos (${photoCount})` : `Messages (${messageCount})`}
        </button>)}
      </div>
      {onOpenArchivedPhotos && (
        <Button type="button" variant="secondary" size="sm" onClick={(event) => onOpenArchivedPhotos(event.currentTarget)}>
          Archived photos
        </Button>
      )}
    </div>
    {!groups.length && <p className="text-sm text-slate-500">Nothing matches these filters.</p>}
    <ol aria-label={filter === "photos" ? "Photos" : "Logbook history"} className="space-y-4">
      {groups.map((group) => <li key={group.day}>
        <h3 className="mb-2 border-b pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{formatDay(group.day)}</h3>
        <ul className="space-y-3">{group.rows.map((row) => row.activity
          ? <ActivityRow key={row.key} item={row.activity} highlight={false} scope={{ kind: "vessel", id: vesselId }} mode={mode} />
          : <li key={row.key}><VesselTimelineEntry e={row.entry!} mode={mode} vesselId={vesselId} onOpenPhoto={onOpenPhoto} /></li>)}</ul>
      </li>)}
    </ol>
    {photoPagination?.hasMore && filter !== "messages" && (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-sm text-slate-600">
        <span>
          {photoPagination.total !== null
            ? `Showing ${photoPagination.loadedCount} of ${photoPagination.total} photos`
            : `Showing ${photoPagination.loadedCount} photos`}
        </span>
        <Button type="button" variant="secondary" size="sm" disabled={photoPagination.loadingMore} onClick={photoPagination.onLoadMore}>
          {photoPagination.loadingMore ? "Loading more…" : "Load more photos"}
        </Button>
      </div>
    )}
  </div>;
}
