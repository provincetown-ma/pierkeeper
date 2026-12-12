import { useMemo, useState } from "react";
import type { components } from "@harbor/core";
import { contextHref } from "../tenant/context";
import { ContextLink } from "../tenant/ContextLink";
import { AuthorityLogo } from "../tideline/AuthorityLogo";
import { StateGlyph } from "../tideline/StateGlyph";
import { FactEditor, type FactEditorPayload } from "./FactEditor";
import {
  GROUP_LABELS,
  TOWN_SHEET_GROUP_ORDER,
  formatCheckedDate,
  formatFactValue,
  formatQualifiers,
  safeHttpUrl,
  type AuthorityFactDetail,
  type AuthorityFieldDefinition,
  type AuthorityFieldGroup,
} from "./factFormat";

type AuthorityHeader = components["schemas"]["AuthorityResearchHeader"];

export type DragState =
  | { kind: "proposed"; id: string; locked: boolean }
  | { kind: "approved"; id: string; groupKey: AuthorityFieldGroup }
  | null;

export function TownSheetPreview({
  authority,
  approvedFacts,
  fields,
  dragItem,
  onSetDragItem,
  onApproveProposed,
  onAddFact,
  onEditApproved,
  onRemoveApproved,
  onReorderGroup,
  className = "",
}: {
  authority: AuthorityHeader;
  approvedFacts: AuthorityFactDetail[];
  fields: AuthorityFieldDefinition[];
  dragItem: DragState;
  onSetDragItem: (item: DragState) => void;
  onApproveProposed: (factId: string) => Promise<void>;
  onAddFact: (payload: FactEditorPayload) => Promise<{ ok: boolean; error?: unknown }>;
  onEditApproved: (factId: string, payload: FactEditorPayload) => Promise<{ ok: boolean; error?: unknown }>;
  onRemoveApproved: (factId: string) => Promise<void>;
  onReorderGroup: (groupKey: AuthorityFieldGroup, factIds: string[]) => Promise<void>;
  className?: string;
}) {
  const [previewWidth, setPreviewWidth] = useState<"desktop" | "390">("desktop");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sheetDropActive, setSheetDropActive] = useState(false);
  const [removeDropActive, setRemoveDropActive] = useState(false);
  const [dropTargetRowId, setDropTargetRowId] = useState<string | null>(null);

  const displayTitle = authority.name || authority.townName || authority.slug;
  const kicker =
    authority.townName && authority.state
      ? `${authority.townName}, ${authority.state}`
      : authority.state ?? null;

  const groupedFacts = useMemo(() => {
    const map = new Map<AuthorityFieldGroup, AuthorityFactDetail[]>();
    for (const g of TOWN_SHEET_GROUP_ORDER) {
      map.set(g, []);
    }
    for (const f of approvedFacts) {
      const list = map.get(f.groupKey);
      if (list) list.push(f);
      else map.set(f.groupKey, [f]);
    }
    return map;
  }, [approvedFacts]);

  const latestChecked = useMemo(() => {
    let best: string | null = null;
    for (const f of approvedFacts) {
      const candidate = f.lastConfirmedAt ?? f.readAt;
      if (!candidate) continue;
      if (!best || candidate > best) best = candidate;
    }
    return formatCheckedDate(best);
  }, [approvedFacts]);

  const canDropProposed = dragItem?.kind === "proposed" && !dragItem.locked;
  const draggingApproved = dragItem?.kind === "approved";

  async function handleReorderMove(groupKey: AuthorityFieldGroup, factId: string, direction: -1 | 1) {
    const list = groupedFacts.get(groupKey) ?? [];
    const idx = list.findIndex((f) => f.id === factId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;
    const next = [...list];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    await onReorderGroup(
      groupKey,
      next.map((f) => f.id),
    );
  }

  async function handleDropOnRow(target: AuthorityFactDetail) {
    setDropTargetRowId(null);
    if (!dragItem || dragItem.kind !== "approved") return;
    if (dragItem.groupKey !== target.groupKey || dragItem.id === target.id) {
      onSetDragItem(null);
      return;
    }
    const list = groupedFacts.get(target.groupKey) ?? [];
    const fromIdx = list.findIndex((f) => f.id === dragItem.id);
    const toIdx = list.findIndex((f) => f.id === target.id);
    onSetDragItem(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...list];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    await onReorderGroup(
      target.groupKey,
      next.map((f) => f.id),
    );
  }

  const defaultSourceUrl = safeHttpUrl(authority.website) ?? "";

  return (
    <section
      aria-label="Town Sheet preview"
      className={["tideline-surface min-w-0 rounded-2xl border border-tideline-line p-4", className]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-tideline-abyss">Town Sheet preview</h2>
          <div
            role="group"
            aria-label="Preview width"
            className="inline-flex rounded-lg border border-tideline-line bg-tideline-paper p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={previewWidth === "desktop"}
              onClick={() => setPreviewWidth("desktop")}
              className={`rounded-md px-2 py-1 font-medium ${
                previewWidth === "desktop"
                  ? "bg-tideline-abyss text-white"
                  : "text-tideline-slate hover:bg-tideline-fog"
              }`}
            >
              Desktop
            </button>
            <button
              type="button"
              aria-pressed={previewWidth === "390"}
              onClick={() => setPreviewWidth("390")}
              className={`rounded-md px-2 py-1 font-medium ${
                previewWidth === "390"
                  ? "bg-tideline-abyss text-white"
                  : "text-tideline-slate hover:bg-tideline-fog"
              }`}
            >
              390 px
            </button>
          </div>
        </div>

        {authority.townGeoid && (
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setAdding((v) => !v);
            }}
            className="rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-xs font-semibold text-tideline-abyss hover:bg-tideline-deep"
          >
            {adding ? "Close form" : "+ Add fact"}
          </button>
        )}
      </div>

      {adding && (
        <div className="mb-3">
          <FactEditor
            mode="add"
            fields={fields}
            defaultSourceUrl={defaultSourceUrl}
            onSave={async (payload) => {
              const res = await onAddFact(payload);
              if (res.ok) setAdding(false);
              return res;
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      <div
        data-testid="town-sheet-frame"
        data-preview-width={previewWidth}
        onDragOver={(e) => {
          if (canDropProposed) {
            e.preventDefault();
            setSheetDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setSheetDropActive(false);
          }
        }}
        onDrop={(e) => {
          if (!canDropProposed || dragItem?.kind !== "proposed") return;
          e.preventDefault();
          setSheetDropActive(false);
          const id = dragItem.id;
          onSetDragItem(null);
          void onApproveProposed(id);
        }}
        className={[
          "tideline-glass-place tideline-type mx-auto rounded-2xl p-5 transition-shadow",
          previewWidth === "390" ? "max-w-[390px]" : "w-full",
          sheetDropActive ? "ring-2 ring-tideline-magenta bg-tideline-magenta/5" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {/* Town Sheet header */}
        <div className="mb-4 border-b border-tideline-line/80 pb-3">
          {kicker && (
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-tideline-muted">
              {kicker}
            </p>
          )}
          <div className="mt-0.5 flex items-center gap-2">
            <AuthorityLogo
              src={authority.logoUrl}
              alt={`${displayTitle} logo`}
              className="h-9 max-w-16 shrink-0 rounded-lg border border-tideline-line/80 bg-tideline-paper/85 object-contain p-1"
            />
            {authority.primaryColor && (
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-tideline-abyss/15"
                style={{ backgroundColor: authority.primaryColor }}
              />
            )}
            <h3 className="min-w-0 truncate text-base font-semibold text-tideline-abyss">{displayTitle}</h3>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StateGlyph
              state={authority.active ? "held" : "open"}
              size="sm"
              label={authority.active ? "Runs on PierKeeper" : "Listed harbor"}
            />
          </div>
          {!authority.active && (
            <p className="mt-2 text-xs text-tideline-slate">
              {latestChecked
                ? `From the town's website, checked ${latestChecked}`
                : "No verified facts yet. Click or drag suggestions onto this sheet."}
            </p>
          )}
        </div>

        {/* Customer Authority live preview + Console note */}
        {authority.active && (
          <div className="mb-4 space-y-2.5">
            <div className="flex flex-col gap-2">
              <ContextLink
                href={contextHref(authority.slug, "/apply")}
                className="flex min-h-10 w-full items-center justify-center rounded-xl bg-tideline-magenta px-4 py-2 text-xs font-semibold text-white hover:bg-tideline-magenta-hover"
              >
                Request a mooring
              </ContextLink>
              <ContextLink
                href={contextHref(authority.slug, "/")}
                className="flex min-h-10 w-full items-center justify-center rounded-xl border border-tideline-line bg-tideline-paper/80 px-4 py-2 text-xs font-semibold text-tideline-abyss hover:bg-tideline-paper"
              >
                Show the moorings
              </ContextLink>
            </div>
            <p className="rounded-xl border border-tideline-line bg-tideline-paper/80 px-3 py-2 text-xs text-tideline-slate">
              Researched facts stay in Console and do not overwrite live PierKeeper town data.
            </p>
          </div>
        )}

        {/* Fixed-order Town Sheet groups */}
        <div className="space-y-4">
          {TOWN_SHEET_GROUP_ORDER.map((groupKey) => {
            const rows = groupedFacts.get(groupKey) ?? [];
            if (authority.active && rows.length === 0) {
              return null;
            }
            return (
              <div key={groupKey} aria-label={GROUP_LABELS[groupKey]}>
                <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-tideline-muted">
                  {GROUP_LABELS[groupKey]}
                </h4>
                {rows.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-tideline-line/80 bg-tideline-paper/40 px-3 py-2 text-xs text-tideline-muted">
                    No facts in {GROUP_LABELS[groupKey].toLowerCase()}.
                  </p>
                ) : (
                  <ul className="divide-y divide-tideline-line/70 rounded-xl border border-tideline-line bg-tideline-paper/90">
                    {rows.map((fact, idx) => {
                      const isEditing = editingId === fact.id;
                      const isDragging = dragItem?.kind === "approved" && dragItem.id === fact.id;
                      const isDropTarget = dropTargetRowId === fact.id;
                      const qualifiers = formatQualifiers(fact.qualifiers);
                      const safeUrl = safeHttpUrl(fact.sourceUrl);
                      const linkValueUrl =
                        fact.valueType === "link" && typeof fact.value === "string"
                          ? safeHttpUrl(fact.value)
                          : null;
                      const formatted = formatFactValue(fact.valueType, fact.value, fact.unit);
                      return (
                        <li
                          key={fact.id}
                          draggable={!isEditing}
                          onDragStart={(e) => {
                            e.dataTransfer?.setData("text/plain", fact.id);
                            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                            onSetDragItem({ kind: "approved", id: fact.id, groupKey: fact.groupKey });
                          }}
                          onDragEnd={() => {
                            onSetDragItem(null);
                            setDropTargetRowId(null);
                            setRemoveDropActive(false);
                          }}
                          onDragOver={(e) => {
                            if (
                              dragItem?.kind === "approved" &&
                              dragItem.groupKey === fact.groupKey &&
                              dragItem.id !== fact.id
                            ) {
                              e.preventDefault();
                              setDropTargetRowId(fact.id);
                            }
                          }}
                          onDragLeave={(e) => {
                            if (
                              dropTargetRowId === fact.id &&
                              !e.currentTarget.contains(e.relatedTarget as Node | null)
                            ) {
                              setDropTargetRowId(null);
                            }
                          }}
                          onDrop={(e) => {
                            if (dragItem?.kind === "approved" && dragItem.groupKey === fact.groupKey) {
                              e.preventDefault();
                              e.stopPropagation();
                              void handleDropOnRow(fact);
                            }
                          }}
                          className={[
                            "px-3 py-2.5 transition-opacity",
                            isDragging ? "opacity-50" : "",
                            isDropTarget ? "ring-2 ring-inset ring-tideline-magenta" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            aria-expanded={isEditing}
                            aria-label={`Edit ${fact.fieldLabel}`}
                            onClick={() => setEditingId((cur) => (cur === fact.id ? null : fact.id))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setEditingId((cur) => (cur === fact.id ? null : fact.id));
                              }
                            }}
                            className="flex cursor-pointer items-start justify-between gap-2 text-left"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-medium text-tideline-muted">
                                  {fact.fieldLabel}
                                </span>
                                {fact.autoApproved && (
                                  <span className="inline-flex items-center rounded-full border border-tideline-line bg-tideline-shoal/60 px-1.5 py-0.5 text-[10px] font-semibold text-tideline-abyss">
                                    Auto
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 break-words text-xs font-semibold text-tideline-abyss tideline-tabular">
                                {formatted}
                              </div>
                              {qualifiers.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {qualifiers.map((q) => (
                                    <span
                                      key={q}
                                      className="rounded-full bg-tideline-fog px-2 py-0.5 text-[10px] font-medium text-tideline-slate"
                                    >
                                      {q}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            {(linkValueUrl || safeUrl) && (
                              <a
                                href={linkValueUrl ?? safeUrl ?? "#"}
                                target="_blank"
                                rel="noreferrer"
                                draggable={false}
                                aria-label={`Open source for ${fact.fieldLabel}`}
                                onClick={(e) => e.stopPropagation()}
                                className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-tideline-slate hover:bg-tideline-fog hover:text-tideline-abyss"
                              >
                                ↗
                              </a>
                            )}
                          </div>

                          {isEditing && (
                            <FactEditor
                              mode="edit-approved"
                              fact={fact}
                              fields={fields}
                              onSave={async (payload) => {
                                const res = await onEditApproved(fact.id, payload);
                                if (res.ok) setEditingId(null);
                                return res;
                              }}
                              onCancel={() => setEditingId(null)}
                              onRemove={async () => {
                                await onRemoveApproved(fact.id);
                                setEditingId(null);
                              }}
                              onMoveUp={
                                idx > 0
                                  ? () => handleReorderMove(groupKey, fact.id, -1)
                                  : undefined
                              }
                              onMoveDown={
                                idx < rows.length - 1
                                  ? () => handleReorderMove(groupKey, fact.id, 1)
                                  : undefined
                              }
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {draggingApproved && (
        <div
          role="region"
          aria-label="Remove from town sheet drop target"
          onDragOver={(e) => {
            e.preventDefault();
            setRemoveDropActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setRemoveDropActive(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setRemoveDropActive(false);
            if (dragItem?.kind === "approved") {
              const id = dragItem.id;
              onSetDragItem(null);
              void onRemoveApproved(id);
            }
          }}
          className={`mt-3 rounded-xl border-2 border-dashed px-4 py-3 text-center text-xs font-semibold transition-colors ${
            removeDropActive
              ? "border-tideline-magenta bg-tideline-magenta/10 text-tideline-magenta"
              : "border-tideline-magenta/45 bg-tideline-paper text-tideline-magenta"
          }`}
        >
          Drop here to remove from town sheet
        </div>
      )}
    </section>
  );
}
