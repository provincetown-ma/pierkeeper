import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";

// The platform apex landing page (PLATFORM_HOST). This is the company/product front
// door — where visitors learn about Harbor Master and where staff sign in to do
// platform work (e.g. manage municipalities). Municipality hosts render the harbor
// map instead (see Root in App.tsx). Marketing content is deferred; for now this is
// the wordmark + a sign-in path.
export default function Landing() {
  const { me, loading, logout } = useAuth();

  return (
    <main className="min-h-screen grid place-items-center bg-slate-50 p-4">
      <div className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-slate-900">
          Harbor<span className="text-sky-600">Master</span>
        </h1>
        <p className="mt-3 text-slate-500">Municipal harbor &amp; mooring management.</p>

        <div className="mt-8">
          {loading ? (
            <p className="text-slate-400 text-sm">Loading…</p>
          ) : me ? (
            <div className="space-y-3 text-sm">
              <p className="text-slate-600">
                Signed in as <span className="font-medium">{me.email}</span>
              </p>
              {me.role === "super_admin" && (
                <Link
                  to="/admin/municipalities"
                  className="inline-block rounded-lg bg-slate-900 px-5 py-2.5 font-medium text-white hover:bg-slate-800"
                >
                  Manage municipalities
                </Link>
              )}
              <div>
                <button
                  onClick={() => void logout()}
                  className="text-slate-500 hover:underline"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <Link
              to="/login"
              className="inline-block rounded-lg bg-slate-900 px-5 py-2.5 font-medium text-white hover:bg-slate-800"
            >
              Sign in
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
