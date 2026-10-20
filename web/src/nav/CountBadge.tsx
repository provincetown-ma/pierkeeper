// CountBadge is the red count on a nav link. Nothing renders for 0; over 999 reads "999+".
export function CountBadge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={`${count > 999 ? "More than 999" : count} ${label}`}
      className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-bold text-white"
    >
      {count > 999 ? "999+" : count}
    </span>
  );
}
