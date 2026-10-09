import { Link } from "react-router-dom";
import { categoryInfo, sentenceParts, timeOfDay, type ActivityItem } from "./feedState";

// One row of the feed. A major row is a full sentence; a minor row (sign-ins, email
// delivery, automatic actions) is smaller, gray and on one line (spec decision 2).
// Names in the sentence link to the person; the vessel name sets the vessel filter.
export function ActivityRow({
  item,
  highlight,
  onVessel,
}: {
  item: ActivityItem;
  highlight: boolean;
  onVessel: (id: string, name: string) => void;
}) {
  const cat = categoryInfo(item.category);
  const minor = item.prominence === "minor";
  const parts = sentenceParts(item.summary, [
    { text: item.actorName, ref: "actor" },
    { text: item.subjectName, ref: "subject" },
    { text: item.vesselName, ref: "vessel" },
  ]);

  function part(p: (typeof parts)[number], i: number) {
    if (p.ref === "actor" && item.actorUserId)
      return <Link key={i} to={`/admin/users/${item.actorUserId}`} className="font-medium hover:underline">{p.text}</Link>;
    if (p.ref === "subject" && item.subjectUserId)
      return <Link key={i} to={`/admin/users/${item.subjectUserId}`} className="font-medium hover:underline">{p.text}</Link>;
    if (p.ref === "vessel" && item.vesselId) {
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
      className={`flex items-baseline gap-3 rounded-lg px-3 transition-colors duration-700 ${
        minor ? "py-1 text-xs text-slate-400" : "py-2 text-sm text-slate-800"
      } ${highlight ? "bg-amber-100" : ""}`}
    >
      <time dateTime={item.occurredAt} className={`w-16 shrink-0 tabular-nums ${minor ? "" : "text-slate-500"}`}>
        {timeOfDay(item.occurredAt)}
      </time>
      <span
        aria-hidden="true"
        title={cat.label}
        className={`inline-flex shrink-0 items-center justify-center rounded-full text-white ${minor ? "h-4 w-4 text-[9px] opacity-60" : "h-5 w-5 text-[11px]"}`}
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
