import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { PageShell } from "../ui/PageShell";
import { ProfileForm } from "../people/ProfileForm";
import { PersonPhotoPicker, RemovePersonPhotoButton } from "../people/PersonPhotoPicker";
import { MfaSettingsCard } from "../account/MfaSettingsCard";
import { MergeAccountPanel } from "../account/MergeAccountPanel";
import { AccountEmailCard } from "../account/AccountEmailCard";

type MyProfile = components["schemas"]["MyProfile"];

// MyProfile is the person's own profile page: the shared ProfileForm, saving to /me/profile.
export default function MyProfile() {
  usePageTitle("My profile");
  const { refresh } = useAuth();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [profileVersion, setProfileVersion] = useState(0);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    const { data, response } = await api.GET("/me/profile");
    if (!response.ok || !data) {
      setLoadError(true);
      return;
    }
    setProfile(data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleMerged = useCallback(async () => {
    await Promise.all([load(), refresh()]);
    setProfileVersion((v) => v + 1);
  }, [load, refresh]);

  return (
    <PageShell
      title="My profile"
      subtitle="Manage the contact details your harbormaster keeps on file. These prefill your permit and mooring applications."
    >
      <div className="mb-6 rounded-xl border border-tideline-line bg-tideline-paper p-5">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-tideline-slate">Profile photo</h2>
        <div className="flex items-center gap-4">
          <PersonPhotoPicker size="lg" />
          <div className="space-y-1 text-sm text-tideline-slate">
            <p>Your photo shows on your account and to the harbormaster. JPEG or PNG, up to 20 MB.</p>
            <RemovePersonPhotoButton />
          </div>
        </div>
      </div>
      {loadError ? (
        <p className="text-sm text-tideline-muted">Couldn't load your profile. Please try again.</p>
      ) : !profile ? (
        <p className="text-sm text-tideline-muted">Loading…</p>
      ) : (
        <div className="rounded-xl border border-tideline-line bg-tideline-paper p-5">
          <ProfileForm
            key={profileVersion}
            fields={profile.fields ?? []}
            initial={(profile.values ?? {}) as Record<string, unknown>}
            onSaved={(saved) => {
              if (saved?.fields) setProfile(saved);
            }}
          />
        </div>
      )}
      <AccountEmailCard />
      <MfaSettingsCard />
      <MergeAccountPanel onMerged={handleMerged} />
    </PageShell>
  );
}
