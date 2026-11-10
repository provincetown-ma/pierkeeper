import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { components, InventoryNode, InventoryTree } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { dollarsToCents, money } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { GLCodeSelect } from "../ui/GLCodeSelect";
import { pathTo } from "./tree";

type GLCode = components["schemas"]["GLCode"];
type PermitType = components["schemas"]["PermitType"];
type Mode = "idle" | "link" | "create";

// InventorySoldBy is the "Sold by" part of the place panel: the permits that sell this place,
// and, in place, the two ways to sell it: link a permit that exists, or create a new one. The
// admin does not go to the permit builder (issue #275). A new permit takes its quantity from
// the places, so this form asks for no quantity. It is not a <form>: it sits beside the
// Details form, and a form never goes inside a form (convention #19).
export function InventorySoldBy({
  node,
  tree,
  brand,
  onChanged,
}: {
  node: InventoryNode;
  tree: InventoryTree;
  brand: string;
  onChanged: () => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [mode, setMode] = useState<Mode>("idle");
  const [types, setTypes] = useState<PermitType[] | null>(null);
  const [glCodes, setGlCodes] = useState<GLCode[]>([]);
  const [typeId, setTypeId] = useState("");
  const [name, setName] = useState(node.name);
  const [price, setPrice] = useState("");
  const [glCodeId, setGlCodeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pathIds = new Set(pathTo(tree.nodes, node.id).map((n) => n.id));
  const linked = tree.linkedTypes.filter((l) => pathIds.has(l.nodeId));
  const linkedIds = new Set(linked.map((l) => l.permitTypeId));
  const nameOf = (id: string) => tree.nodes.find((n) => n.id === id)?.name ?? "";

  // Another place starts with the choices closed.
  const { clearAll } = fe;
  useEffect(() => {
    setMode("idle");
    setTypeId("");
    setName(node.name);
    setPrice("");
    clearAll();
    // Only a change of node resets; node.name is read for the new node.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id]);

  const open = useCallback(
    async (next: Mode) => {
      fe.clearAll();
      setMode(next);
      if (next === "link" && types === null) {
        const { data } = await api.GET("/admin/permit-types");
        setTypes(data ?? []);
      }
      if (next === "create" && glCodes.length === 0) {
        const { data } = await api.GET("/admin/gl-codes");
        setGlCodes(data ?? []);
      }
    },
    [fe, types, glCodes.length],
  );

  const createGLCode = useCallback(
    async (code: string): Promise<GLCode | null> => {
      const { data, response } = await api.POST("/admin/gl-codes", { body: { code } });
      if (!response.ok || !data) {
        flash.error("Couldn't create that GL code.");
        return null;
      }
      setGlCodes((prev) => (prev.some((c) => c.id === data.id) ? prev.map((c) => (c.id === data.id ? data : c)) : [...prev, data]));
      return data;
    },
    [flash],
  );

  // The mooring permit sells moorings, never places. A permit that sells this place already
  // is not offered again.
  const choices = (types ?? []).filter((t) => t.spatialMode !== "mooring" && !linkedIds.has(t.id));

  async function link() {
    fe.clearAll();
    if (!typeId) return fe.setFieldError("permitTypeId", "Choose a permit.");
    setBusy(true);
    await apiCall(() => api.POST("/admin/inventory/nodes/{id}/permit-types", { params: { path: { id: node.id } }, body: { permitTypeId: typeId } }), {
      flash,
      success: "Permit linked. It sells this place now.",
      onSuccess: () => {
        setMode("idle");
        setTypeId("");
        onChanged();
      },
      onError: (_status, err) => {
        if (serverField(err) !== "permitTypeId") return false;
        fe.setFieldError("permitTypeId", serverMessage(err) ?? "Choose another permit.");
        return true;
      },
    });
    setBusy(false);
  }

  async function create() {
    fe.clearAll();
    const errs: Record<string, string> = {};
    const priceCents = dollarsToCents(price);
    if (!name.trim()) errs.name = "Give the permit a name.";
    if (price.trim() === "" || Number.isNaN(priceCents) || priceCents < 0) errs.price = "Enter the price, for example 25.00. Use 0 for a free permit.";
    if (!glCodeId) errs.glCode = "Choose a GL code.";
    if (Object.keys(errs).length > 0 || !glCodeId) return fe.setErrors(errs);
    setBusy(true);
    await apiCall(
      () =>
        api.POST("/admin/permit-types", {
          body: { name: name.trim(), priceCents, glCodeId, active: true, billingPeriod: "annual", spatialMode: "inventory", inventoryNodeIds: [node.id] },
        }),
      {
        flash,
        success: "Permit created. It sells this place now.",
        onSuccess: () => {
          setMode("idle");
          setTypes(null);
          onChanged();
        },
        onError: (_status, err) => {
          const f = serverField(err);
          const key = f === "priceCents" ? "price" : f === "glCodeId" ? "glCode" : f === "name" || f === "slug" ? "name" : null;
          if (!key) return false;
          fe.setFieldError(key, serverMessage(err) ?? "Check this value.");
          return true;
        },
      },
    );
    setBusy(false);
  }

  const input = "w-full rounded-sm border px-2 py-1";
  return (
    <section aria-label="Sold by" className="space-y-2 text-sm">
      <div className="font-medium text-slate-700">Sold by</div>
      {linked.length === 0 ? (
        <p className="text-xs text-slate-500">No permit sells this place yet. Link a permit or create one here.</p>
      ) : (
        <ul className="list-disc pl-5 text-slate-600">
          {linked.map((l) => (
            <li key={`${l.permitTypeId}-${l.nodeId}`}>
              {l.permitTypeName}
              {l.nodeId !== node.id && <span className="text-slate-400"> (through {nameOf(l.nodeId)})</span>}
            </li>
          ))}
        </ul>
      )}

      {mode === "idle" && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => void open("link")}>
            Link a permit
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => void open("create")}>
            Create a permit
          </Button>
        </div>
      )}

      {mode === "link" && (
        <div role="group" aria-label="Link a permit" className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <label className="block">
            <span className="block text-slate-600 mb-1">Permit</span>
            <select
              id="inv-link-permitTypeId"
              className={`${input} ${fieldBorder(fe.errors.permitTypeId)}`}
              value={typeId}
              disabled={types === null}
              onChange={(e) => {
                fe.clearField("permitTypeId");
                setTypeId(e.target.value);
              }}
            >
              <option value="">{types === null ? "Loading…" : choices.length === 0 ? "No other permit" : "Choose a permit…"}</option>
              {choices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {money(t.priceCents)}
                </option>
              ))}
            </select>
            <FieldError msg={fe.errors.permitTypeId} />
          </label>
          <p className="text-xs text-slate-500">
            The permit sells {node.kind === "group" ? `${node.name} and every place in it` : node.name}. Its quantity comes from the places.
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={() => void link()}>
              {busy ? "Saving…" : "Link"}
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setMode("idle")}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {mode === "create" && (
        <div role="group" aria-label="Create a permit" className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <label className="block">
            <span className="block text-slate-600 mb-1">Permit name</span>
            <input
              id="inv-new-permit-name"
              className={`${input} ${fieldBorder(fe.errors.name)}`}
              value={name}
              onChange={(e) => {
                fe.clearField("name");
                setName(e.target.value);
              }}
            />
            <FieldError msg={fe.errors.name} />
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">Price for one year ($)</span>
            <input
              id="inv-new-permit-price"
              inputMode="decimal"
              className={`w-32 rounded-sm border px-2 py-1 ${fieldBorder(fe.errors.price)}`}
              value={price}
              placeholder="25.00"
              onChange={(e) => {
                fe.clearField("price");
                setPrice(e.target.value);
              }}
            />
            <FieldError msg={fe.errors.price} />
          </label>
          <div>
            <label htmlFor="inv-new-permit-gl" className="block text-slate-600 mb-1">
              GL code
            </label>
            <GLCodeSelect
              id="inv-new-permit-gl"
              codes={glCodes}
              value={glCodeId}
              onChange={(id) => {
                fe.clearField("glCode");
                setGlCodeId(id);
              }}
              onCreate={createGLCode}
              error={fe.errors.glCode}
            />
            <FieldError msg={fe.errors.glCode} />
          </div>
          <p className="text-xs text-slate-500">
            The permit is active and sells {node.kind === "group" ? `${node.name} and every place in it` : node.name}. Its quantity comes from the places. Change
            the billing period, the questions and the waitlist in{" "}
            <Link to="/admin/permit-types" className="underline" style={{ color: brand }}>
              the permit settings
            </Link>
            .
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={() => void create()}>
              {busy ? "Saving…" : "Create permit"}
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setMode("idle")}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
