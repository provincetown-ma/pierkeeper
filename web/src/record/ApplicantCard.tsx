import { useMemo } from "react";
import { Link } from "react-router-dom";
import type { components } from "@harbor/core";
import { requiredAtSubmit } from "../lib/fieldRequirement";
import { isEmptyProfileValue } from "../lib/profile";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { ProfileForm } from "../people/ProfileForm";
import { ProfileSummary } from "../people/ProfileSummary";
import { fmtDate } from "./format";

type Applicant = components["schemas"]["ApplicantSummary"];
type ProfileField = components["schemas"]["ProfileField"];

// ApplicantCard is the admin's view of who applied: the account, and the applicant's profile
// against the municipality's schema, with what is still missing. The harbormaster can fill the
// profile in with the shared ProfileForm. Admin view only.
export function ApplicantCard({
  applicant,
  profileFields,
  editing,
  onEdit,
  onCancel,
  onSaved,
  brand,
}: {
  applicant: Applicant;
  profileFields: ProfileField[];
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSaved: () => void;
  brand: string;
}) {
  const a = applicant;
  const values = (a.profileValues ?? {}) as Record<string, unknown>;
  const complete = a.profileComplete;
  const missing = useMemo(
    () => profileFields.filter((f) => requiredAtSubmit(f.requirement) && isEmptyProfileValue(f.type, values[f.key])),
    [profileFields, values],
  );

  return (
    <Card className="p-4 space-y-2">
      <h2 className="text-sm font-semibold text-slate-500">Applicant</h2>
      <div className="font-medium text-slate-800">{a.displayName || a.email}</div>
      <dl className="text-sm space-y-1">
        <DetailRow label="Email" value={a.email} />
        {a.phone && <DetailRow label="Phone" value={a.phone} />}
        <DetailRow
          label="Account"
          value={
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                a.accountStatus === "active" ? "bg-green-100 text-green-800" : "bg-slate-200 text-slate-600"
              }`}
            >
              {a.accountStatus}
            </span>
          }
        />
        <DetailRow label="Email verified" value={a.emailVerified ? "verified" : "unverified"} />
        <DetailRow label="Member since" value={fmtDate(a.createdAt)} />
      </dl>

      {profileFields.length > 0 && (
        <div className="rounded-lg border bg-slate-50 p-3">
          <div className="flex items-center justify-between gap-2">
            {complete ? (
              <span className="text-xs font-medium text-green-700">Profile complete ✓</span>
            ) : (
              <span className="text-xs font-medium text-amber-700">
                Profile incomplete — missing: {missing.map((f) => f.label).join(", ") || "—"}
              </span>
            )}
            {!editing && (
              <button onClick={onEdit} className="text-xs hover:underline" style={{ color: brand }}>
                {complete ? "Edit profile" : "Fill in"}
              </button>
            )}
          </div>
          <div className="mt-2">
            {editing ? (
              <ProfileForm
                fields={profileFields}
                initial={values}
                userId={a.userId}
                submitLabel="Save profile"
                idPrefix="hm-profile"
                onCancel={onCancel}
                onSaved={onSaved}
              />
            ) : (
              <ProfileSummary fields={profileFields} values={values} />
            )}
          </div>
        </div>
      )}

      <Link to={`/admin/users/${a.userId}`} className="inline-block text-sm hover:underline" style={{ color: brand }}>
        View user →
      </Link>
    </Card>
  );
}
