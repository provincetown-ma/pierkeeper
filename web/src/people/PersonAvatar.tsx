import { apiPath } from "../lib/appBase";

/**
 * PersonAvatar is THE picture of a person: their profile photo, or their initials on the
 * municipality's color. The photo's URL is in the viewer's own area (convention #20):
 * `/me/photo/image` for the person, `/admin/users/{id}/photo/image` for the harbormaster.
 * `photoUpdatedAt` is part of the URL, so a new photo is never served from the old cache.
 */
export function personPhotoUrl(mode: "personal" | "admin", memberId: string | null, photoUpdatedAt: string | null | undefined): string | null {
  if (!photoUpdatedAt) return null;
  const base = apiPath(mode === "admin" ? `/admin/users/${memberId ?? ""}/photo/image` : "/me/photo/image");
  return `${base}?size=thumb&v=${encodeURIComponent(photoUpdatedAt)}`;
}

export function initialsOf(name: string): string {
  return (
    name
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?"
  );
}

const SIZES = { sm: "h-8 w-8 text-xs", md: "h-12 w-12 text-base", lg: "h-28 w-28 text-3xl" } as const;

export function PersonAvatar({
  name,
  photoUrl,
  brand,
  size = "md",
}: {
  name: string;
  photoUrl: string | null;
  brand: string;
  size?: keyof typeof SIZES;
}) {
  const cls = `${SIZES[size]} shrink-0 rounded-full`;
  if (photoUrl) {
    return <img src={photoUrl} alt={`Photo of ${name}`} className={`${cls} object-cover bg-slate-100`} />;
  }
  return (
    <span
      role="img"
      aria-label={`No photo of ${name}`}
      className={`${cls} flex items-center justify-center font-semibold text-white`}
      style={{ background: brand }}
    >
      {initialsOf(name)}
    </span>
  );
}
