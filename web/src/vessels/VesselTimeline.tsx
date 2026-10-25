import { Link } from "react-router-dom";
import type { components } from "@harbor/core";
import { formatDay } from "../lib/format";
import { Paragraphs } from "../messages/Paragraphs";
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";

type TimelineEntry = components["schemas"]["TimelineEntry"];
type VesselMessage = components["schemas"]["VesselMessage"];
type VesselPhoto = components["schemas"]["VesselPhoto"];

/** The local calendar day of a timestamp, as YYYY-MM-DD (the key of a day heading). */
export function localDay(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** groupByDay keeps the server's order (oldest first) and starts a group at each new day. */
export function groupByDay(entries: TimelineEntry[]): { day: string; entries: TimelineEntry[] }[] {
  const groups: { day: string; entries: TimelineEntry[] }[] = [];
  for (const e of entries) {
    const day = localDay(e.at);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.entries.push(e);
    else groups.push({ day, entries: [e] });
  }
  return groups;
}

function timeOf(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function photoCount(n: number): string {
  return n === 1 ? "1 photo" : `${n} photos`;
}

/** PhotoStrip shows photos as thumbnails; each opens the full image. */
function PhotoStrip({ photos, mode, vesselId }: { photos: VesselPhoto[]; mode: VesselMode; vesselId: string }) {
  if (photos.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Photos in this entry">
      {photos.map((p) => {
        const notShared = mode === "admin" && p.source === "harbormaster" && !p.sharedWithOwner;
        return (
          <li key={p.id} className="w-24">
            <a href={vesselPhotoUrl(mode, vesselId, p.id, "full")} target="_blank" rel="noreferrer" className="block">
              <img
                src={vesselPhotoUrl(mode, vesselId, p.id, "thumb")}
                alt={p.caption || "Photo"}
                className="h-24 w-24 rounded-md bg-slate-100 object-cover"
              />
            </a>
            {notShared && (
              <span className="mt-1 inline-block rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                Not shared
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function authorLabel(m: VesselMessage, mode: VesselMode): string {
  if (m.authorRole === "owner") return mode === "personal" ? "You" : m.authorName || "The owner";
  if (m.authorRole === "staff") return m.authorName || "The harbormaster";
  return "";
}

function MessageEntry({ m, mode, vesselId }: { m: VesselMessage; mode: VesselMode; vesselId: string }) {
  if (m.authorRole === "system") {
    return (
      <div className="text-sm text-slate-500">
        <span className="mr-2 text-xs text-slate-400">{timeOf(m.createdAt)}</span>
        {m.body}
        <PhotoStrip photos={m.photos} mode={mode} vesselId={vesselId} />
      </div>
    );
  }
  const fromStaff = m.authorRole === "staff";
  return (
    <div className={`rounded-lg border p-3 ${fromStaff ? "border-sky-200 bg-sky-50" : "border-slate-200 bg-white"}`}>
      <div className="flex flex-wrap items-baseline gap-2 text-sm">
        {m.unread && <span className="inline-block h-2 w-2 rounded-full bg-sky-500" aria-label="Unread" />}
        <span className="font-semibold text-slate-800">{authorLabel(m, mode)}</span>
        <span className="text-xs text-slate-500">{timeOf(m.createdAt)}</span>
        {m.asksReply && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Asked for a reply</span>
        )}
      </div>
      {m.body && (
        <div className="mt-1 text-sm">
          <Paragraphs text={m.body} />
        </div>
      )}
      <PhotoStrip photos={m.photos} mode={mode} vesselId={vesselId} />
    </div>
  );
}

function Entry({ e, mode, vesselId }: { e: TimelineEntry; mode: VesselMode; vesselId: string }) {
  if (e.kind === "message" && e.message) return <MessageEntry m={e.message} mode={mode} vesselId={vesselId} />;
  if (e.kind === "photos") {
    const photos = e.photos ?? [];
    const who =
      e.photosSource === "owner"
        ? mode === "personal"
          ? "You"
          : "The owner"
        : e.uploadedBy || "The harbormaster";
    return (
      <div className="text-sm text-slate-500">
        <span className="mr-2 text-xs text-slate-400">{timeOf(e.at)}</span>
        {who} added {photoCount(photos.length)}.
        <PhotoStrip photos={photos} mode={mode} vesselId={vesselId} />
      </div>
    );
  }
  // application | permit: one linked line.
  const title = e.title || "";
  return (
    <div className="text-sm text-slate-600">
      <span className="mr-2 text-xs text-slate-400">{timeOf(e.at)}</span>
      {e.link ? (
        <Link to={e.link} className="font-medium text-slate-700 hover:underline">
          {title}
        </Link>
      ) : (
        <span className="font-medium text-slate-700">{title}</span>
      )}
    </div>
  );
}

/**
 * VesselTimeline is the ONE history of a vessel, in both areas: the conversation, the photos
 * added, and the vessel's applications and permits, oldest first under day headings. The
 * server decides what the viewer may see; the page only draws it.
 */
export function VesselTimeline({ entries, mode, vesselId }: { entries: TimelineEntry[]; mode: VesselMode; vesselId: string }) {
  if (entries.length === 0) {
    return <p className="text-sm text-slate-500">Nothing here yet.</p>;
  }
  return (
    <ol aria-label="Timeline" className="space-y-4">
      {groupByDay(entries).map((g) => (
        <li key={g.day}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{formatDay(g.day)}</h3>
          <ul className="space-y-2">
            {g.entries.map((e, i) => (
              <li key={`${e.kind}-${e.message?.id ?? e.at}-${i}`}>
                <Entry e={e} mode={mode} vesselId={vesselId} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
