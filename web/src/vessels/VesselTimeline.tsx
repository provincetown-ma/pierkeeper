import { Link } from "react-router";
import type { components } from "@harbor/core";
import { SubjectPills, subjectRoute, timelineEntrySubjects } from "../activity/SubjectPills";
import { formatDay } from "../lib/format";
import { Paragraphs } from "../messages/Paragraphs";
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";
import { photoSourceLine } from "./VesselPhotos";

type TimelineEntry = components["schemas"]["TimelineEntry"];
type VesselMessage = components["schemas"]["VesselMessage"];
type VesselPhoto = components["schemas"]["VesselPhoto"];

function EmailEvidence({ message }: { message: VesselMessage }) {
  if (!message.emailRequested || !message.emailStatus) return null;
  const status = message.emailStatus;
  return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700"
    title={status === "sent" ? "The email provider accepted this email. Delivery is not confirmed." : undefined}>
    Email {status}
  </span>;
}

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

/** PhotoStrip opens the shared viewer from an authorized thumbnail. */
function PhotoStrip({ photos, mode, vesselId, onOpenPhoto }: { photos: VesselPhoto[]; mode: VesselMode; vesselId: string; onOpenPhoto?: OpenPhoto }) {
  if (photos.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Photos in this entry">
      {photos.map((p) => {
        const notShared = mode === "admin" && p.source === "harbormaster" && !p.sharedWithOwner;
        return (
          <li key={p.id} className="w-24">
            <button type="button" onClick={(event) => onOpenPhoto?.(p.id, event.currentTarget)} className="block" aria-label={`Open photo: ${p.caption || "Photo"}`}>
              <img
                src={vesselPhotoUrl(mode, vesselId, p.id, "thumb")}
                alt={p.caption || "Photo"}
                className="h-24 w-24 rounded-md bg-slate-100 object-cover"
              />
            </button>
            {p.caption && <p className="mt-1 text-xs text-slate-700 wrap-anywhere">{p.caption}</p>}
            {p.isHero && <p className="text-xs font-medium text-emerald-700">Profile photo</p>}
            {photoSourceLine(p, mode) && <p className="text-xs text-slate-500">{photoSourceLine(p, mode)}</p>}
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

type OpenPhoto = (photoId: string, invoker: HTMLElement) => void;

function MessageEntry({ m, mode, vesselId, onOpenPhoto }: { m: VesselMessage; mode: VesselMode; vesselId: string; onOpenPhoto?: OpenPhoto }) {
  if (m.authorRole === "system") {
    return (
      <div className="text-sm text-slate-500">
        <time dateTime={m.createdAt} className="mr-2 text-xs text-slate-400 tideline-tabular">{timeOf(m.createdAt)}</time>
        {m.body}
        <EmailEvidence message={m} />
        <PhotoStrip photos={m.photos} mode={mode} vesselId={vesselId} onOpenPhoto={onOpenPhoto} />
      </div>
    );
  }
  const fromStaff = m.authorRole === "staff";
  return (
    <div className={`rounded-lg border p-3 ${fromStaff ? "border-sky-200 bg-sky-50" : "border-slate-200 bg-white"}`}>
      <div className="flex flex-wrap items-baseline gap-2 text-sm">
        {m.unread && <span className="inline-block h-2 w-2 rounded-full bg-sky-500" aria-label="Unread" />}
        <span className="font-semibold text-slate-800">{authorLabel(m, mode)}</span>
        <span className="text-xs text-slate-500">{m.authorRole === "owner" ? "Owner" : "Harbormaster"}</span>
        {m.unread && <span className="text-xs font-medium text-sky-700">New</span>}
        <time dateTime={m.createdAt} className="text-xs text-slate-500 tideline-tabular">{timeOf(m.createdAt)}</time>
        <EmailEvidence message={m} />
        {m.asksReply && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Asked for a reply</span>
        )}
      </div>
      {m.body && (
        <div className="mt-1 text-sm">
          <Paragraphs text={m.body} />
        </div>
      )}
      <PhotoStrip photos={m.photos} mode={mode} vesselId={vesselId} onOpenPhoto={onOpenPhoto} />
    </div>
  );
}

export function VesselTimelineEntry({ e, mode, vesselId, onOpenPhoto }: { e: TimelineEntry; mode: VesselMode; vesselId: string; onOpenPhoto?: OpenPhoto }) {
  if (e.kind === "message" && e.message) return <MessageEntry m={e.message} mode={mode} vesselId={vesselId} onOpenPhoto={onOpenPhoto} />;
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
        <time dateTime={e.at} className="mr-2 text-xs text-slate-400 tideline-tabular">{timeOf(e.at)}</time>
        {who} added {photoCount(photos.length)}.
        <PhotoStrip photos={photos} mode={mode} vesselId={vesselId} onOpenPhoto={onOpenPhoto} />
      </div>
    );
  }
  // application | permit: one linked line + shared subject pills.
  const title = e.title || "";
  const authorizedLink = e.link ? subjectRoute({ kind: e.kind === "permit" ? "permit" : "application", link: e.link }, mode) : null;
  const pills = timelineEntrySubjects(e);
  return (
    <div className="text-sm text-slate-600">
      <time dateTime={e.at} className="mr-2 text-xs text-slate-400 tideline-tabular">{timeOf(e.at)}</time>
      {authorizedLink ? (
        <Link to={authorizedLink} className="font-medium text-slate-700 hover:underline rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta">
          {title}
        </Link>
      ) : (
        <span className="font-medium text-slate-700">{title}</span>
      )}
      <SubjectPills subjects={pills} mode={mode} scope={{ kind: "vessel", id: vesselId }} className="mt-1" />
    </div>
  );
}

/**
 * VesselTimeline is the ONE history of a vessel, in both areas: the conversation, the photos
 * added, and the vessel's applications and permits, oldest first under day headings. The
 * server decides what the viewer may see; the page only draws it.
 */
export function VesselTimeline({ entries, mode, vesselId, onOpenPhoto }: { entries: TimelineEntry[]; mode: VesselMode; vesselId: string; onOpenPhoto?: OpenPhoto }) {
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
                <VesselTimelineEntry e={e} mode={mode} vesselId={vesselId} onOpenPhoto={onOpenPhoto} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
