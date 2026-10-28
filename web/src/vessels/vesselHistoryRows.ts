import type { components } from "@harbor/core";
import { rangeBounds, type ActivityItem, type Filters } from "../activity/feedState";

type Entry = components["schemas"]["TimelineEntry"];
type Photo = components["schemas"]["VesselPhoto"];
export type VesselHistoryRow = { key: string; at: string; entry?: Entry; activity?: ActivityItem; search?: string };

export function rowPhotos(row: VesselHistoryRow): Photo[] {
  return row.entry?.message?.photos ?? row.entry?.photos ?? [];
}

export function humanMessage(row: VesselHistoryRow): boolean {
  return row.entry?.kind === "message" && row.entry.message?.authorRole !== "system";
}

// Source IDs establish identity. An excerpt or matching timestamp never establishes duplication.
export function mergeVesselHistory(entries: Entry[], photos: Photo[], activities: ActivityItem[]): VesselHistoryRow[] {
  const result = new Map<string, VesselHistoryRow>();
  const messageIDs = new Set(entries.flatMap((e) => e.message ? [e.message.id] : []));
  const photoIDs = new Set(entries.flatMap((e) => e.message?.photos.map((p) => p.id) ?? []));
  for (const original of entries) {
    let entry = original;
    if (entry.kind === "photos") {
      const visible = (entry.photos ?? []).filter((p) => !photoIDs.has(p.id));
      visible.forEach((p) => photoIDs.add(p.id));
      if (!visible.length) continue;
      entry = { ...entry, photos: visible };
    }
    const identity = entry.message?.id ?? (entry.kind === "photos"
      ? [...(entry.photos ?? []).map((p) => p.id)].sort().join(",")
      : `${entry.event}:${entry.applicationId || entry.reference}:${entry.permitId || ""}:${entry.at}`);
    const key = `${entry.kind}:${identity}`;
    result.set(key, { key, at: entry.at, entry });
  }
  for (const photo of photos) {
    if (photoIDs.has(photo.id)) continue;
    photoIDs.add(photo.id);
    const key = `photo:${photo.id}`;
    result.set(key, { key, at: photo.createdAt, entry: { at: photo.createdAt, kind: "photos", photos: [photo], photosSource: photo.source, uploadedBy: photo.uploadedByName ?? undefined } });
  }
  const feedEvent: Record<string, string> = {
    "application.submitted": "applied", "application.withdrawn": "withdrawn", "application.rejected": "rejected",
    "permit.granted": "granted", "permit.renewed": "renewed", "permit.revoked": "revoked", "permit.expired": "expired",
  };
  for (const activity of activities) {
    const enrich = (row: VesselHistoryRow) => { row.search = [row.search, activity.summary, activity.actorName, activity.subjectName, activity.vesselName].filter(Boolean).join(" "); };
    const messageId = activity.detail.messageId;
    if (typeof messageId === "string" && messageIDs.has(messageId)) {
      const row = result.get(`message:${messageId}`);
      if (row) enrich(row);
      continue;
    }
    const photoId = activity.detail.photoId;
    if (activity.kind === "vessel.photo_added" && typeof photoId === "string" && photoIDs.has(photoId)) continue;
    const addedPhotoIds = activity.detail.photoIds;
    if (activity.kind === "vessel.photo_added" && Array.isArray(addedPhotoIds) && addedPhotoIds.length
      && addedPhotoIds.every((id) => typeof id === "string" && photoIDs.has(id))) continue;
    const to = activity.detail.to;
    const event = activity.kind === "application.status" || activity.kind === "application.issued" || activity.kind === "system.waitlist_offer"
      ? (to === "submitted" ? "applied" : typeof to === "string" ? to : undefined) : feedEvent[activity.kind];
    if (event) {
      const matching = [...result.values()].filter((row) => row.entry?.event === event
        && (row.entry.permitId && row.entry.permitId === activity.permitId || row.entry.applicationId && row.entry.applicationId === activity.applicationId));
      if (event === "expired") {
        // The timeline derives current expiry from the term end. The feed records the later expiry job.
        // Prefer that recorded event, retaining earlier expirations of a renewed permit.
        for (const row of matching) {
          if (row.entry?.permitId === activity.permitId && Date.parse(activity.occurredAt) >= Date.parse(row.at)) result.delete(row.key);
        }
      }
      // Repeated lifecycle changes retain their distinct source occurrences.
      const exact = event === "expired" ? undefined : matching.find((row) => new Date(row.at).getTime() === new Date(activity.occurredAt).getTime());
      if (exact) {
        const row = exact;
        enrich(row);
        if (row.entry) row.entry = { ...row.entry, title: activity.summary };
        continue;
      }
    }
    const key = `activity:${activity.id}`;
    result.set(key, { key, at: activity.occurredAt, activity });
  }
  return [...result.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key));
}

export function filterVesselHistory(rows: VesselHistoryRow[], filters?: Filters, ownerMemberId?: string | null): VesselHistoryRow[] {
  if (!filters) return rows;
  const bounds = rangeBounds(filters, new Date());
  const q = filters.q.toLocaleLowerCase();
  const selected = rows.filter((row) => {
    // Activity rows already use these filters on the server.
    if (row.activity) return true;
    const e = row.entry!;
    if (filters.hideMinor && e.event === "expired") return false;
    const category = e.kind === "message" ? "messages" : e.kind === "photos" ? "vessels" : e.kind === "application" ? "applications" : "permits";
    if (filters.categories.length && !filters.categories.includes(category)) return false;
    const at = new Date(row.at).getTime();
    if (bounds.from && at < bounds.from.getTime() || bounds.to && at > bounds.to.getTime()) return false;
    if (filters.person && filters.person !== ownerMemberId && filters.person !== e.message?.authorUserId) return false;
    const text = [row.search, e.title, e.message?.body, e.message?.authorName, ...rowPhotos(row).map((p) => p.caption)].filter(Boolean).join(" ").toLocaleLowerCase();
    return !q || text.includes(q);
  });
  return filters.order === "oldest" ? [...selected].reverse() : selected;
}
