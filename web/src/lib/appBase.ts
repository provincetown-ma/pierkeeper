import { currentBasePath } from "../tenant/context";

// The ONE place that knows where this town's app and API live (appBase.test.ts guards it):
//   appBase()      "https://harbormaster.boats/provincetown" (the origin alone at the root)
//   apiPath(p)     "/provincetown/api/v1" + p, a relative API path for an href, an <img src>
//                  or a fetch helper that resolves against the document
//   apiUrl(p)      the absolute form of apiPath(p), for a MapLibre tile template
//   absoluteUrl(p) the origin + an app-relative path (a path that already carries the town)
// A raw fetch, an upload, a tile, a download link or a copied link always carries the town,
// so it never lands on the root API, where the server answers 404. Each one reads the town at
// call time (tenant/context.ts), so it follows a change of town.
export function appBase(): string {
  return window.location.origin + currentBasePath();
}

export function apiPath(path: string): string {
  return `${currentBasePath()}/api/v1${path}`;
}

export function apiUrl(path: string): string {
  return window.location.origin + apiPath(path);
}

export function absoluteUrl(appRelativePath: string): string {
  return window.location.origin + appRelativePath;
}

// The host a person types to reach the app, for display only (the console shows "host/slug").
export function appHost(): string {
  return window.location.host;
}
