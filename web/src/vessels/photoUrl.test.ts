import { describe, it, expect } from "vitest";
import { vesselPagePath, vesselPhotoUrl } from "./photoUrl";

describe("vesselPhotoUrl", () => {
  it("builds the personal and the admin image routes", () => {
    expect(vesselPhotoUrl("personal", "v1", "p1", "thumb")).toBe("/provincetown/api/v1/vessels/v1/photos/p1/image?size=thumb");
    expect(vesselPhotoUrl("admin", "v1", "p1", "full")).toBe("/provincetown/api/v1/admin/vessels/v1/photos/p1/image?size=full");
    expect(vesselPhotoUrl("personal", "v1", "p1", "thumb", true)).toBe("/provincetown/api/v1/vessels/v1/photos/p1/image?size=thumb&archived=true");
    expect(vesselPhotoUrl("admin", "v1", "p1", "full", true)).toBe("/provincetown/api/v1/admin/vessels/v1/photos/p1/image?size=full&archived=true");
  });
});

describe("vesselPagePath", () => {
  it("points into the viewer's own area", () => {
    expect(vesselPagePath("personal", "v1")).toBe("/account/vessels/v1");
    expect(vesselPagePath("admin", "v1")).toBe("/console/vessels/v1");
  });
});
