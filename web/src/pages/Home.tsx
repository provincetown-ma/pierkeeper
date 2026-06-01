import { useTenant } from "../tenant/TenantThemeProvider";

export default function Home() {
  const tenant = useTenant();

  // Platform context (no tenant resolved) — generic landing.
  if (!tenant) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-50">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-slate-800">Harbor Master</h1>
          <p className="text-slate-500 mt-2">
            Municipal harbor management platform.
          </p>
        </div>
      </main>
    );
  }

  // Tenant context — identity rendered entirely from data, never hardcoded.
  return (
    <main
      className="min-h-screen grid place-items-center"
      style={{ background: tenant.theme.primaryColor }}
    >
      <div className="bg-white/90 rounded-2xl px-10 py-8 text-center shadow-xl">
        <h1
          className="text-3xl font-bold"
          style={{ color: tenant.theme.primaryColor }}
        >
          {tenant.name}
        </h1>
        <p className="text-gray-600 mt-2">Welcome to your harbor.</p>
      </div>
    </main>
  );
}
