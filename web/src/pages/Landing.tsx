import { Link } from "react-router-dom";

// The platform apex landing page (PLATFORM_HOST), shown to logged-out visitors — the
// company/product front door with a sign-in path. A signed-in super-admin is sent
// straight to the console by Root (see App.tsx), so this page is the logged-out view
// only. Municipality hosts render the harbor map instead. Marketing content deferred.
export default function Landing() {
  return (
    <main className="min-h-screen grid place-items-center bg-slate-50 p-4">
      <div className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-slate-900">
          Harbor<span className="text-sky-600">Master</span>
        </h1>
        <p className="mt-3 text-slate-500">Municipal harbor &amp; mooring management.</p>
        <div className="mt-8">
          <Link
            to="/login"
            className="inline-block rounded-lg bg-slate-900 px-5 py-2.5 font-medium text-white hover:bg-slate-800"
          >
            Sign in
          </Link>
        </div>
      </div>
    </main>
  );
}
