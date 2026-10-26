import type { ActivityItem } from "../activity/feedState";

export function logbookItem(id: number, overrides: Partial<ActivityItem> = {}): ActivityItem {
  const now = new Date().toISOString();
  return {
    id, occurredAt: now, recordedAt: now,
    kind: "vessel.updated", category: "vessels", prominence: "major", actorKind: "staff",
    actorName: "Harbor staff", subjectName: "", vesselName: "",
    summary: "Harbor staff updated a vessel", link: "", detail: {},
    ...overrides,
  };
}
