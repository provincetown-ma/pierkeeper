import { Link } from "react-router";
import { categoryInfo, sentenceParts, timeOfDay, type ActivityItem } from "./feedState";

// One row of the feed. A major row is a full sentence; a minor row (sign-ins, email
// delivery, automatic actions) uses muted text and stays on one line (spec decision 2).
// Names in the sentence link to the person; the vessel name sets the vessel filter.
export function ActivityRow({
  item,
  highlight,
  onVessel,
}: {
  item: ActivityItem;
  highlight: boolean;
  onVessel?: (id: string, name: string) => void;
}) {
  const cat = categoryInfo(item.category);
  const minor = item.prominence === "minor";
  const detail = (item.detail ?? {}) as Record<string, unknown>;
  const impersonatorName = typeof detail.impersonatorName === "string" ? detail.impersonatorName : "";
  const impersonatedName = typeof detail.impersonatedName === "string" ? detail.impersonatedName : "";
  const impersonatedUserId = typeof detail.impersonatedUserId === "string" ? detail.impersonatedUserId : "";
  const summaryText =
    impersonatorName && impersonatedName && !item.summary.includes(" on behalf of ")
      ? `${impersonatorName} on behalf of ${impersonatedName}: ${item.summary}`
      : item.summary;
  const parts = sentenceParts(summaryText, [
    { text: item.actorName || impersonatorName, ref: "actor" },
    { text: item.subjectName, ref: "subject" },
    ...(impersonatedName && impersonatedUserId && impersonatedUserId !== item.subjectUserId
      ? [{ text: impersonatedName, ref: "impersonated" as const }]
      : []),
    { text: item.vesselName, ref: "vessel" },
  ]);

  function part(p: (typeof parts)[number], i: number) {
    if (p.ref === "actor" && item.actorUserId)
      return <Link key={i} to={`/console/users/${item.actorUserId}`} className="font-medium hover:underline">{p.text}</Link>;
    if (p.ref === "subject" && item.subjectUserId)
      return <Link key={i} to={`/console/users/${item.subjectUserId}`} className="font-medium hover:underline">{p.text}</Link>;
    if (p.ref === "impersonated" && impersonatedUserId)
      return <Link key={i} to={`/console/users/${impersonatedUserId}`} className="font-medium hover:underline">{p.text}</Link>;
    if (p.ref === "vessel" && item.vesselId && onVessel) {
      const id = item.vesselId;
      return (
        <button key={i} type="button" className="font-medium underline decoration-dotted hover:decoration-solid" title={`Show only ${p.text}`} onClick={() => onVessel(id, p.text)}>
          {p.text}
        </button>
      );
    }
    return <span key={i}>{p.text}</span>;
  }

  return (
    <li
      data-testid={`activity-${item.id}`}
      data-prominence={item.prominence}
      data-highlight={highlight ? "true" : undefined}
      className={`flex items-baseline gap-3 rounded-lg px-3 text-sm transition-colors duration-700 ${
        minor ? "py-1 text-slate-500" : "py-2 text-slate-800"
      } ${highlight ? "bg-amber-100" : ""}`}
    >
      <time dateTime={item.occurredAt} className={`w-16 shrink-0 tabular-nums ${minor ? "" : "text-slate-500"}`}>
        {timeOfDay(item.occurredAt)}
      </time>
      <span
        aria-hidden="true"
        title={cat.label}
        className={`inline-flex shrink-0 items-center justify-center h-5 w-5 rounded-full text-[11px] text-white ${minor ? "opacity-60" : ""}`}
        style={{ background: cat.color }}
      >
        {cat.icon}
      </span>
      <span className="sr-only">{cat.label}:</span>
      <span className={`min-w-0 flex-1 ${minor ? "truncate whitespace-nowrap" : ""}`}>{parts.map(part)}</span>
      {item.link && (
        <Link to={item.link} className={`shrink-0 hover:underline ${minor ? "" : "text-slate-500"}`} aria-label={`Open: ${item.summary}`}>
          Open
        </Link>
      )}
    </li>
  );
}
