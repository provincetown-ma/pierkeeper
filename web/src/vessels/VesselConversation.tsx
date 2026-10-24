import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { actionItemsChanged } from "../nav/useActionItems";
import type { VesselMode } from "./photoUrl";
import { VesselTimeline } from "./VesselTimeline";
import { VesselComposer } from "./VesselComposer";

type VesselThread = components["schemas"]["VesselThread"];
type TimelineEntry = components["schemas"]["TimelineEntry"];

/**
 * VesselConversation is the Timeline section of the vessel page: the vessel's history and,
 * under it, the composer. Opening it marks the thread read for the viewer and tells the bell.
 * `onPhotosChanged` lets the page reload the gallery when the composer adds or shares photos.
 */
export function VesselConversation({
  vesselId,
  mode,
  ownerUnknown = false,
  onPhotosChanged,
}: {
  vesselId: string;
  mode: VesselMode;
  ownerUnknown?: boolean;
  onPhotosChanged: () => void;
}) {
  const asAdmin = mode === "admin";
  const [thread, setThread] = useState<VesselThread | null>(null);
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const markedRead = useRef(false);

  const load = useCallback(async () => {
    const path = { params: { path: { id: vesselId } } };
    const [t, tl] = await Promise.all(
      asAdmin
        ? [api.GET("/admin/vessels/{id}/messages", path), api.GET("/admin/vessels/{id}/timeline", path)]
        : [api.GET("/vessels/{id}/messages", path), api.GET("/vessels/{id}/timeline", path)],
    );
    setThread((t.data as VesselThread | undefined) ?? null);
    setEntries((tl.data as TimelineEntry[] | undefined) ?? []);
  }, [asAdmin, vesselId]);

  const markRead = useCallback(async () => {
    const path = { params: { path: { id: vesselId } } };
    try {
      if (asAdmin) await api.POST("/admin/vessels/{id}/messages/read", path);
      else await api.POST("/vessels/{id}/messages/read", path);
    } finally {
      actionItemsChanged();
    }
  }, [asAdmin, vesselId]);

  useEffect(() => {
    markedRead.current = false;
    void load().then(() => {
      if (markedRead.current) return;
      markedRead.current = true;
      void markRead();
    });
  }, [load, markRead]);

  return (
    <section className="space-y-3" aria-labelledby="vessel-timeline-heading">
      <h2 id="vessel-timeline-heading" className="text-lg font-semibold text-slate-800">
        Timeline
      </h2>
      {entries === null ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : (
        <VesselTimeline entries={entries} mode={mode} vesselId={vesselId} />
      )}
      {ownerUnknown && <p className="text-sm text-slate-500">The owner is unknown. You cannot send owner messages.</p>}
      {thread && !ownerUnknown && (
        <VesselComposer
          thread={thread}
          mode={mode}
          vesselId={vesselId}
          onPhotosUploaded={onPhotosChanged}
          onSent={() => {
            void load().then(() => void markRead());
            onPhotosChanged();
          }}
        />
      )}
    </section>
  );
}
