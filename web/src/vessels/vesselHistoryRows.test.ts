import { describe, expect, it } from "vitest";
import type { components } from "@harbor/core";
import { DEFAULT_FILTERS } from "../activity/feedState";
import { logbookItem } from "../test/logbook";
import { filterVesselHistory, humanMessage, mergeVesselHistory, rowPhotos } from "./vesselHistoryRows";

type Photo = components["schemas"]["VesselPhoto"];
type Entry = components["schemas"]["TimelineEntry"];
const photo = (id: string): Photo => ({ id, vesselId: "v1", source: "harbormaster", sharedWithOwner: false, caption: id,
  width: 800, height: 600, sizeBytes: 10, isHero: false, createdAt: "2026-10-26T10:00:00Z" });
const message: Entry = { kind: "message", at: "2026-10-26T11:00:00Z", message: {
  id: "m1", body: "Check the line", authorName: "Dana", authorRole: "staff", asksReply: true, unread: true,
  createdAt: "2026-10-26T11:00:00Z", photos: [photo("p1")],
} };

describe("combined vessel history", () => {
  it("uses source identities to deduplicate attached photos and feed messages without dropping other activity", () => {
    const rows = mergeVesselHistory([message, message, { kind: "photos", at: "2026-10-26T10:00:00Z", photos: [photo("p1"), photo("p2")] }],
      [photo("p1"), photo("p2"), photo("p3")], [
        logbookItem(1, { kind: "vessel.message_from_staff", detail: { messageId: "m1" }, summary: "Dana wrote to Jane about this vessel" }),
        logbookItem(2, { kind: "vessel.photo_added", detail: { photoId: "p2" } }),
        logbookItem(8, { kind: "vessel.photo_added", detail: { photoIds: ["p1", "p2"] } }),
        logbookItem(3, { kind: "vessel.photo_removed", detail: { photoId: "old" }, summary: "Removed an old photo" }),
      ]);
    expect(rows.filter(humanMessage)).toHaveLength(1);
    expect(rows.flatMap((row) => rowPhotos(row).map((p) => p.id)).sort()).toEqual(["p1", "p2", "p3"]);
    expect(rows.filter((r) => r.activity).map((r) => r.activity?.id)).toEqual([3]);
    expect(rows.find((r) => r.entry?.message)?.key).toBe("message:m1");
    const searched = filterVesselHistory(rows, { ...DEFAULT_FILTERS, q: "Jane" });
    expect(searched.some((r) => r.entry?.message?.id === "m1")).toBe(true);
  });

  it("retains distinct lifecycle occurrences and uses the richer matching activity sentence", () => {
    const events: Entry[] = [
      { kind: "application", event: "withdrawn", applicationId: "a1", at: "2026-10-26T13:00:00Z", title: "Application withdrawn" },
      { kind: "permit", event: "renewed", applicationId: "a2", permitId: "p10", at: "2025-10-26T10:00:00Z", title: "Renewed in 2025" },
      { kind: "permit", event: "renewed", applicationId: "a2", permitId: "p10", at: "2026-10-26T10:00:00Z", title: "Renewed in 2026" },
    ];
    const rows = mergeVesselHistory(events, [], [
      logbookItem(4, { kind: "application.status", applicationId: "a1", occurredAt: events[0].at, detail: { to: "withdrawn" }, summary: "Jane withdrew the application" }),
      logbookItem(5, { kind: "permit.renewed", permitId: "p10", occurredAt: events[1].at, summary: "Jane renewed in 2025" }),
      logbookItem(6, { kind: "permit.renewed", permitId: "p10", occurredAt: events[2].at, summary: "Jane renewed in 2026" }),
    ]);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.entry?.title)).toEqual(["Jane withdrew the application", "Jane renewed in 2026", "Jane renewed in 2025"]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
    expect(events[0].title).toBe("Application withdrawn");
  });

  it("uses common date/category filters and includes attachments in both photo and message counts", () => {
    const rows = mergeVesselHistory([message, { kind: "message", at: "2026-10-26T12:00:00Z", message: { ...message.message!, id: "system", authorRole: "system", photos: [photo("p2")] } }], [], []);
    expect(rows.filter(humanMessage)).toHaveLength(1);
    expect(new Set(rows.flatMap((row) => rowPhotos(row).map((p) => p.id))).size).toBe(2);
    expect(filterVesselHistory(rows, { ...DEFAULT_FILTERS, categories: ["permits"] })).toEqual([]);
    expect(filterVesselHistory(rows, { ...DEFAULT_FILTERS, range: "custom", from: "2026-10-27T00:00", to: "" })).toEqual([]);
    expect(filterVesselHistory(rows, { ...DEFAULT_FILTERS, order: "oldest" })[0].entry?.message?.id).toBe("m1");
  });

  it("keeps one current expiry when the expiry job runs after the term ends, without losing earlier expirations", () => {
    const entry: Entry = { kind: "permit", event: "expired", applicationId: "a1", permitId: "p1", at: "2026-10-26T00:00:00Z", title: "Permit expired" };
    const old = logbookItem(10, { kind: "permit.expired", permitId: "p1", occurredAt: "2025-10-26T08:00:00Z" });
    const current = logbookItem(11, { kind: "permit.expired", permitId: "p1", occurredAt: "2026-10-27T08:00:00Z" });
    expect(mergeVesselHistory([entry], [], [old])).toHaveLength(2);
    expect(filterVesselHistory(mergeVesselHistory([entry], [], []), { ...DEFAULT_FILTERS, hideMinor: true })).toHaveLength(0);
    const rows = mergeVesselHistory([entry], [], [old, current]);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.activity?.id)).toEqual([11, 10]);
    expect(mergeVesselHistory([entry], [], [{ ...current, occurredAt: entry.at }])).toHaveLength(1);
  });
});
