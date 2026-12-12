import { useState, type ReactNode } from "react";

const APPROVED_LOGO_PATH_RE =
  /^\/api\/v1\/(?:towns\/[^/?#]+\/logo|authorities\/[^/?#]+\/logo|admin\/authorities\/[^/?#]+\/logos\/[^/?#]+\/file)(?:\?[^#]*)?$/;

/**
 * Return a normalized approved Authority logo API path, or null for any unvalidated URL.
 */
export function safeAuthorityLogoUrl(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !APPROVED_LOGO_PATH_RE.test(trimmed)) return null;
  return trimmed;
}

export interface AuthorityLogoProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallback?: ReactNode;
}

/**
 * Render a Superuser-approved Authority Logo image, falling back cleanly when missing or errored.
 */
export function AuthorityLogo({
  src,
  alt,
  className = "h-8 max-w-16 shrink-0 rounded-md object-contain",
  fallback = null,
}: AuthorityLogoProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const safeSrc = safeAuthorityLogoUrl(src);

  if (!safeSrc || failedSrc === safeSrc) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      className={className}
      onError={() => setFailedSrc(safeSrc)}
    />
  );
}
