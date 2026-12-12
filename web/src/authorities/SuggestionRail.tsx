import { useState } from "react";
import { StateGlyph } from "../tideline/StateGlyph";
import { AUTHORITY_PRIMARY_BUTTON_CLASS, AUTHORITY_SECONDARY_BUTTON_CLASS } from "./AuthorityBadges";
import { FactEditor, type FactEditorPayload } from "./FactEditor";
import type { DragState } from "./TownSheetPreview";
import {
  GROUP_LABELS,
  formatConfidence,
  formatFactValue,
  formatQualifiers,
  safeHttpUrl,
  sourceKindBadge,
  type AuthorityFactDetail,
  type AuthorityFieldDefinition,
} from "./factFormat";

export function SuggestionRail({
  title,
  proposedFacts,
  proposedFields,
  allFields,
  dragItem,
  onSetDragItem,
  onApproveFact,
  onEditAndApproveFact,
  onRejectFact,
  onRemoveApprovedFact,
  onDecideField,
  changedOnly,
  onToggleChangedOnly,
  showChangedToggle = false,
  className = "",
}: {
  title: string;
  proposedFacts: AuthorityFactDetail[];
  proposedFields?: AuthorityFieldDefinition[];
  allFields: AuthorityFieldDefinition[];
  dragItem: DragState;
  onSetDragItem: (item: DragState) => void;
  onApproveFact: (fact: AuthorityFactDetail) => Promise<void>;
  onEditAndApproveFact: (factId: string, payload: FactEditorPayload) => Promise<{ ok: boolean; error?: unknown }>;
  onRejectFact: (factId: string) => Promise<void>;
  onRemoveApprovedFact: (factId: string) => Promise<void>;
  onDecideField?: (fieldKey: string, decision: "approve" | "reject") => Promise<void>;
  changedOnly?: boolean;
  onToggleChangedOnly?: (next: boolean) => void;
  showChangedToggle?: boolean;
  className?: string;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyFieldKey, setBusyFieldKey] = useState<string | null>(null);
  const [busyFactId, setBusyFactId] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);

  const acceptingApprovedDrop = dragItem?.kind === "approved";

  async function handleFieldDecision(key: string, decision: "approve" | "reject") {
    if (!onDecideField) return;
    setBusyFieldKey(key);
    try {
      await onDecideField(key, decision);
    } finally {
      setBusyFieldKey(null);
    }
  }

  async function handleApprove(fact: AuthorityFactDetail) {
    if (busyFactId === fact.id) return;
    setBusyFactId(fact.id);
    try {
      await onApproveFact(fact);
    } finally {
      setBusyFactId(null);
    }
  }

  async function handleReject(factId: string) {
    setBusyFactId(factId);
    try {
      await onRejectFact(factId);
    } finally {
      setBusyFactId(null);
    }
  }

  return (
    <section
      aria-label={title}
      onDragOver={(e) => {
        if (acceptingApprovedDrop) {
          e.preventDefault();
          setDropActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropActive(false);
        }
      }}
      onDrop={(e) => {
        if (!acceptingApprovedDrop || dragItem?.kind !== "approved") return;
        e.preventDefault();
        setDropActive(false);
        const id = dragItem.id;
        onSetDragItem(null);
        void onRemoveApprovedFact(id);
      }}
      className={[
        "min-w-0 space-y-3 rounded-2xl border border-tideline-line bg-tideline-deep p-4 transition-colors",
        dropActive ? "border-tideline-magenta bg-tideline-magenta/5" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-tideline-abyss">{title}</h2>
        {showChangedToggle && onToggleChangedOnly && (
          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-tideline-slate">
            <input
              type="checkbox"
              checked={Boolean(changedOnly)}
              onChange={(e) => onToggleChangedOnly(e.target.checked)}
              className="h-4 w-4 rounded border-tideline-line accent-tideline-magenta"
            />
            <span>Changed only</span>
          </label>
        )}
      </div>

      {/* Proposed new fields (left rail top) */}
      {proposedFields && proposedFields.length > 0 && (
        <div className="space-y-2 rounded-xl border border-tideline-magenta/40 bg-tideline-paper p-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-tideline-magenta">
            Proposed new fields
          </h3>
          {proposedFields.map((fld) => (
            <div
              key={fld.key}
              className="rounded-lg border border-tideline-line bg-tideline-deep p-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-semibold text-tideline-abyss">{fld.label}</span>
                <span className="rounded-full border border-tideline-line bg-tideline-paper px-2 py-0.5 text-[10px] font-medium text-tideline-slate">
                  {GROUP_LABELS[fld.groupKey]} · {fld.valueType}
                </span>
              </div>
              <div className="mt-0.5 tideline-mono text-[11px] text-tideline-muted">{fld.key}</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyFieldKey === fld.key}
                  onClick={() => void handleFieldDecision(fld.key, "approve")}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${AUTHORITY_PRIMARY_BUTTON_CLASS}`}
                >
                  Approve field
                </button>
                <button
                  type="button"
                  disabled={busyFieldKey === fld.key}
                  onClick={() => void handleFieldDecision(fld.key, "reject")}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${AUTHORITY_SECONDARY_BUTTON_CLASS}`}
                >
                  Reject field
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pending suggestions */}
      {proposedFacts.length === 0 ? (
        <p className="rounded-xl border border-dashed border-tideline-line bg-tideline-paper/60 px-3 py-4 text-center text-xs text-tideline-muted">
          No pending suggestions.
        </p>
      ) : (
        <div className="space-y-2.5">
          {proposedFacts.map((fact) => {
            const locked = fact.fieldState !== "approved";
            const isEditing = editingId === fact.id;
            const isDragging = dragItem?.kind === "proposed" && dragItem.id === fact.id;
            const confidence = formatConfidence(fact.confidence);
            const srcBadge = sourceKindBadge(fact.sourceKind);
            const qualifiers = formatQualifiers(fact.qualifiers);
            const safeSrc = safeHttpUrl(fact.sourceUrl);
            const safeLinked = safeHttpUrl(fact.linkedFromUrl);
            const formattedValue = formatFactValue(fact.valueType, fact.value, fact.unit);
            const replacesFormatted = fact.replacesFact
              ? formatFactValue(fact.valueType, fact.replacesFact.value, fact.unit)
              : null;

            return (
              <article
                key={fact.id}
                aria-label={`Suggestion for ${fact.fieldLabel}`}
                draggable={!locked && !isEditing}
                onDragStart={(e) => {
                  e.dataTransfer?.setData("text/plain", fact.id);
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                  onSetDragItem({ kind: "proposed", id: fact.id, locked });
                }}
                onDragEnd={() => onSetDragItem(null)}
                onClick={() => {
                  if (locked || isEditing || busyFactId === fact.id) return;
                  void handleApprove(fact);
                }}
                className={[
                  "rounded-xl border border-tideline-line bg-tideline-paper p-3 text-left transition-colors",
                  !locked && !isEditing ? "cursor-pointer hover:border-tideline-magenta" : "",
                  isDragging ? "opacity-50" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="rounded-full border border-tideline-line bg-tideline-fog px-2 py-0.5 text-[10px] font-semibold text-tideline-slate">
                    {GROUP_LABELS[fact.groupKey]}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {confidence && (
                      <span className="tideline-tabular rounded-full border border-tideline-line bg-tideline-fog px-2 py-0.5 text-[10px] font-semibold text-tideline-slate">
                        {confidence}
                      </span>
                    )}
                    {locked && (
                      <span className="inline-flex items-center rounded-full border border-tideline-magenta/45 bg-tideline-paper px-2 py-0.5 text-[10px] font-semibold text-tideline-magenta">
                        <StateGlyph state="asked_for" label="Approve field first" size="sm" />
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-1.5 text-xs font-medium text-tideline-slate">
                  {fact.fieldLabel}
                </div>
                <div className="mt-0.5 break-words text-sm font-semibold text-tideline-abyss tideline-tabular">
                  {formattedValue}
                </div>

                {qualifiers.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {qualifiers.map((q) => (
                      <span
                        key={q}
                        className="rounded-full border border-tideline-line bg-tideline-fog px-2 py-0.5 text-[10px] font-medium text-tideline-slate"
                      >
                        {q}
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-1.5 text-[11px] text-tideline-muted">
                  {replacesFormatted ? `Replaces ${replacesFormatted}` : "New fact"}
                </div>

                {fact.quote && (
                  <blockquote className="mt-2 border-l-2 border-tideline-line pl-2 text-[11px] italic text-tideline-slate">
                    {fact.quote}
                  </blockquote>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${srcBadge.className}`}
                  >
                    {srcBadge.label}
                  </span>
                  {safeSrc && (
                    <a
                      href={safeSrc}
                      target="_blank"
                      rel="noreferrer"
                      draggable={false}
                      onClick={(e) => e.stopPropagation()}
                      className="text-[11px] font-medium text-tideline-abyss underline hover:text-tideline-magenta"
                    >
                      Source ↗
                    </a>
                  )}
                  {safeLinked && (
                    <a
                      href={safeLinked}
                      target="_blank"
                      rel="noreferrer"
                      draggable={false}
                      onClick={(e) => e.stopPropagation()}
                      className="text-[11px] text-tideline-muted underline hover:text-tideline-abyss"
                    >
                      Linked from ↗
                    </a>
                  )}
                </div>

                <div
                  className="mt-2.5 flex items-center gap-2 border-t border-tideline-line/60 pt-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => setEditingId((cur) => (cur === fact.id ? null : fact.id))}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${AUTHORITY_SECONDARY_BUTTON_CLASS}`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busyFactId === fact.id}
                    onClick={() => void handleReject(fact.id)}
                    className="rounded-lg border border-tideline-magenta/40 bg-tideline-paper px-2.5 py-1 text-xs font-medium text-tideline-magenta hover:bg-tideline-magenta/5 disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>

                {isEditing && (
                  <div onClick={(e) => e.stopPropagation()}>
                    <FactEditor
                      mode="edit-proposed"
                      fact={fact}
                      fields={allFields}
                      onSave={async (payload) => {
                        const res = await onEditAndApproveFact(fact.id, payload);
                        if (res.ok) setEditingId(null);
                        return res;
                      }}
                      onCancel={() => setEditingId(null)}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
