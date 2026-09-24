import { useEffect, useState } from "react";
import { loadConnectAndInitialize, type StripeConnectInstance } from "@stripe/connect-js/pure";
import { ConnectAccountOnboarding, ConnectComponentsProvider, ConnectNotificationBanner } from "@stripe/react-connect-js";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import { Button } from "./Button";

type Session = components["schemas"]["ConnectResponse"];

export function BankOnboarding({
  session,
  onExit,
  showNotifications,
}: {
  session: Session;
  onExit: () => void;
  // Stripe's notification banner only renders for an account that has ALREADY completed
  // onboarding — during first-time setup it renders nothing and logs "The account has not
  // been onboarded yet" on every query. So mount it only when returning to an account
  // that's already connected, where it carries real notices (documents requested, a
  // capability at risk) that our own readiness summary doesn't spell out.
  showNotifications?: boolean;
}) {
  const brand = useBrand();
  const { retainConnectInstance } = useAuth();
  const [instance, setInstance] = useState<StripeConnectInstance | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let initialSecret: string | null = session.clientSecret;
    let active = true;
    const connect = loadConnectAndInitialize({
      publishableKey: session.publishableKey,
      appearance: { variables: { colorPrimary: brand } },
      fetchClientSecret: async () => {
        if (initialSecret) {
          const secret = initialSecret;
          initialSecret = null;
          return secret;
        }
        try {
          const { data, response } = await api.POST("/admin/finance/connect", {});
          if (!active || !response.ok || !data?.clientSecret) throw new Error("Couldn't refresh bank account setup.");
          return data.clientSecret;
        } catch (err) {
          if (active) setError(true);
          throw err;
        }
      },
    });
    retainConnectInstance(connect);
    setInstance(connect);
    return () => { active = false; initialSecret = null; };
  }, [session, brand, retainConnectInstance]);
  return (
    <section aria-label="Bank account setup" className="space-y-3">
      <p className="text-sm text-slate-600">
        Stripe may open a secure window to verify your access to the municipality's payment account.
        After authentication, continue setup here. Payments settle directly to the municipality's bank account.
      </p>
      {error && <p role="alert">Couldn't load bank account setup. Close it and try again.</p>}
      {instance && <ConnectComponentsProvider connectInstance={instance}>
        {/* Shares this Connect instance, so it costs no extra Account Session. */}
        {showNotifications && <ConnectNotificationBanner onLoadError={() => setError(true)} />}
        <ConnectAccountOnboarding onExit={onExit} onLoadError={() => setError(true)} collectionOptions={{ fields: "eventually_due", futureRequirements: "include" }} />
      </ConnectComponentsProvider>}
      <Button type="button" variant="secondary" onClick={onExit}>Close bank account setup</Button>
    </section>
  );
}
