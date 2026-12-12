import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import {
  ComplianceStatusBadge,
  formatDay,
  oneYearAfter,
  selectClass,
  tidelineCalloutActionClass,
  tidelineCardClass,
  tidelineCheckboxClass,
  tidelineLabelClass,
  tidelinePrimaryButtonClass,
  tidelineSecondaryButtonClass,
  tidelineSurfaceClass,
  todayInMassachusetts,
} from "./shared";

type Device = components["schemas"]["ComplianceDevice"];
type DeviceInput = components["schemas"]["ComplianceDeviceInput"];
type PersonRef = components["schemas"]["PersonRef"];

// The four checks of 201 CMR 17.04(5)-(7), with how to check each one on a Mac and on Windows.
const CHECKS: { key: "diskEncrypted" | "automaticUpdates" | "firewallOn" | "malwareProtection"; label: string; how: string }[] = [
  { key: "diskEncrypted", label: "Disk encryption is on", how: "Mac: System Settings → Privacy & Security → FileVault. Windows: Settings → Privacy & security → Device encryption (or BitLocker)." },
  { key: "automaticUpdates", label: "Automatic updates are on", how: "Mac: System Settings → General → Software Update → Automatic updates. Windows: Settings → Windows Update." },
  { key: "firewallOn", label: "The firewall is on", how: "Mac: System Settings → Network → Firewall. Windows: Settings → Privacy & security → Windows Security → Firewall." },
  { key: "malwareProtection", label: "Malware protection is on and current", how: "Mac: built in (XProtect) when updates are on. Windows: Microsoft Defender in Windows Security." },
];

// Devices (#266, #548, 201 CMR 17.04(5)-(7)): each computer that can reach personal information,
// and its yearly check. Each super user records their own computer.
export default function DevicesPage() {
  usePageTitle("Devices");
  const { me } = useAuth();
  const [rows, setRows] = useState<Device[] | null>(null);
  const [people, setPeople] = useState<PersonRef[]>([]);
  const [editing, setEditing] = useState<string | null>(null); // a device id, or "new"

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/compliance/devices");
    setRows(data ?? []);
  }, []);

  useEffect(() => {
    void load();
    void api.GET("/admin/compliance/program").then(({ data }) => setPeople(data?.superUsers ?? []));
  }, [load]);

  const done = (saved: boolean) => {
    setEditing(null);
    if (saved) void load();
  };
  const mine = people.find((p) => p.email.toLowerCase() === me?.email.toLowerCase())?.id ?? "";

  return (
    <PageShell
      title="Devices"
      subtitle="Each computer that can reach personal information: the production data on Railway, the console, or downloaded documents. Check each one once a year."
      maxWidth="max-w-4xl"
    >
      <div className={tidelineSurfaceClass}>
        {editing === "new" ? (
          <DeviceForm people={people} defaultOwner={mine} onDone={done} />
        ) : (
          <div className="mb-4">
            <Button className={tidelinePrimaryButtonClass} onClick={() => setEditing("new")}>Add a computer</Button>
          </div>
        )}
        <ul className="space-y-4">
          {rows === null && <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>Loading…</li>}
          {rows?.map((d) => {
            const failed = CHECKS.filter((c) => !d[c.key]);
            return (
              <li key={d.id} className={`${tidelineCardClass} p-5 text-sm`}>
                {editing === d.id ? (
                  <DeviceForm device={d} people={people} defaultOwner={mine} onDone={done} />
                ) : (
                  <>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="text-base font-semibold text-tideline-abyss">{d.name}</h2>
                        <div className="text-tideline-muted">
                          {d.ownerName}{d.operatingSystem ? " · " : ""}
                          {d.operatingSystem && <span className="tideline-mono">{d.operatingSystem}</span>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <ComplianceStatusBadge
                          label={failed.length ? "Action needed" : "Passed"}
                          tone={failed.length ? "action" : "ok"}
                        />
                        <Button size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => setEditing(d.id)}>
                          Check again <span className="sr-only">{d.name}</span>
                        </Button>
                      </div>
                    </div>
                    <ul className="mb-2 grid gap-1 sm:grid-cols-2">
                      {CHECKS.map((c) => (
                        <li key={c.key} className={d[c.key] ? "text-tideline-abyss" : "font-medium text-tideline-magenta"}>
                          {d[c.key] ? "✓" : "✗"} {d[c.key] ? c.label : `Not done: ${c.label.toLowerCase()}`}
                        </li>
                      ))}
                    </ul>
                    {d.notes && <p className="mb-2 whitespace-pre-wrap text-tideline-slate">{d.notes}</p>}
                    <p className="tideline-mono tideline-tabular text-xs text-tideline-muted">
                      Checked {formatDay(d.checkedOn)} · next check by {formatDay(d.nextCheckOn)}
                    </p>
                  </>
                )}
              </li>
            );
          })}
          {rows?.length === 0 && <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>No computers recorded yet.</li>}
        </ul>
      </div>
    </PageShell>
  );
}

function DeviceForm({ device, people, defaultOwner, onDone }: { device?: Device; people: PersonRef[]; defaultOwner: string; onDone: (saved: boolean) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const today = todayInMassachusetts();
  const [form, setForm] = useState<DeviceInput>(() => ({
    ownerId: device?.ownerId ?? defaultOwner, name: device?.name ?? "", operatingSystem: device?.operatingSystem ?? "",
    diskEncrypted: device?.diskEncrypted ?? false, automaticUpdates: device?.automaticUpdates ?? false,
    firewallOn: device?.firewallOn ?? false, malwareProtection: device?.malwareProtection ?? false, notes: device?.notes ?? "",
    // A save is a new check: today, and the next one a year later.
    checkedOn: today, nextCheckOn: oneYearAfter(today),
  }));
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function remove() {
    if (!device) return;
    setBusy(true);
    await apiCall(() => api.DELETE("/admin/compliance/devices/{id}", { params: { path: { id: device.id } } }), {
      flash,
      success: `${device.name} removed.`,
      onSuccess: () => onDone(true),
    });
    setBusy(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!form.ownerId) { fe.setFieldError("ownerId", "Choose the super user who uses this computer."); return; }
    if (!form.name.trim()) { fe.setFieldError("name", "Enter a name for the computer."); return; }
    setBusy(true);
    await apiCall(
      () => device
        ? api.PUT("/admin/compliance/devices/{id}", { params: { path: { id: device.id } }, body: form })
        : api.POST("/admin/compliance/devices", { body: form }),
      {
        flash,
        success: "Check recorded.",
        onSuccess: () => onDone(true),
        onError: (_status, err) => {
          const field = serverField(err);
          if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
          return false;
        },
      },
    );
    setBusy(false);
  }

  return (
    <form onSubmit={submit} aria-label={device ? `Check ${device.name}` : "Add a computer"} className={device ? "" : `mb-6 ${tidelineCardClass} p-5`}>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <label className="mb-4 block">
          <span className={tidelineLabelClass}>Used by</span>
          <select className={selectClass} value={form.ownerId} onChange={(e) => { fe.clearField("ownerId"); setForm({ ...form, ownerId: e.target.value }); }}>
            <option value="">Choose a super user</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <FieldError msg={fe.errors.ownerId} />
        </label>
        <TextField label="Computer" maxLength={100} placeholder="Arel's MacBook" value={form.name}
          onChange={(e) => { fe.clearField("name"); setForm({ ...form, name: e.target.value }); }} error={fe.errors.name} />
        <TextField label="Operating system (optional)" maxLength={100} placeholder="macOS 26.5" value={form.operatingSystem ?? ""}
          onChange={(e) => setForm({ ...form, operatingSystem: e.target.value })} error={fe.errors.operatingSystem} />
      </div>
      <fieldset className="mb-4">
        <legend className="mb-2 text-sm font-medium text-tideline-slate">Tick each check that passes today</legend>
        {CHECKS.map((c) => (
          <label key={c.key} className="mb-3 flex items-start gap-2 text-sm text-tideline-abyss">
            <input type="checkbox" className={tidelineCheckboxClass} checked={form[c.key]} onChange={(e) => setForm({ ...form, [c.key]: e.target.checked })} />
            <span>{c.label}<span className="block text-xs text-tideline-muted">{c.how}</span></span>
          </label>
        ))}
      </fieldset>
      <label className="mb-4 block">
        <span className={tidelineLabelClass}>Notes (optional)</span>
        <textarea rows={2} maxLength={5000} className={selectClass} value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </label>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Checked on" type="date" max={today} value={form.checkedOn} onChange={(e) => setForm({ ...form, checkedOn: e.target.value })} error={fe.errors.checkedOn} />
        <TextField label="Next check" type="date" value={form.nextCheckOn} onChange={(e) => setForm({ ...form, nextCheckOn: e.target.value })} error={fe.errors.nextCheckOn} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Saving…" : "Record the check"}</Button>
        <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => onDone(false)}>Cancel</Button>
        {device && !confirmRemove && (
          <Button type="button" variant="secondary" className={`${tidelineSecondaryButtonClass} sm:ml-auto`} onClick={() => setConfirmRemove(true)}>
            Remove this computer
          </Button>
        )}
      </div>
      {device && confirmRemove && (
        <div role="group" aria-label="Confirm" className={`mt-3 ${tidelineCalloutActionClass}`}>
          <p className="mb-2">Remove {device.name}? Do this only when the computer no longer reaches personal information, and its disk is erased.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" className={tidelinePrimaryButtonClass} disabled={busy} onClick={() => void remove()}>Remove it</Button>
            <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => setConfirmRemove(false)}>Keep it</Button>
          </div>
        </div>
      )}
    </form>
  );
}
