import { Link } from "react-router-dom";
import { usePageTitle } from "../usePageTitle";

// The platform apex landing page (PLATFORM_HOST): the public marketing front door,
// shown to logged-out visitors. A signed-in super-admin is redirected to the console by
// Root (App.tsx); municipality hosts render the harbor map. No self-serve signup —
// municipalities are provisioned by the platform team, so the prospect CTA is a demo
// request and staff use "Sign in".
const DEMO_MAILTO =
  "mailto:inquiry@harbormaster.boats?subject=HarborMaster%20inquiry&body=Tell%20us%20about%20your%20harbor%3A";

export default function Landing() {
  usePageTitle("Municipal harbor & mooring management");
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <Nav />
      <Hero />
      <Features />
      <HowItWorks />
      <ForMunicipalities />
      <FinalCTA />
      <Footer />
    </div>
  );
}

function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-bold tracking-tight ${className}`}>
      Harbor<span className="text-sky-600">Master</span>
    </span>
  );
}

function Nav() {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-100 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        <Wordmark className="text-xl" />
        <nav className="flex items-center gap-2 sm:gap-4 text-sm">
          <a href="#features" className="hidden sm:inline text-slate-600 hover:text-slate-900">Features</a>
          <a href="#how" className="hidden sm:inline text-slate-600 hover:text-slate-900">How it works</a>
          <Link to="/login" className="rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-100">Sign in</Link>
          <a href={DEMO_MAILTO} className="rounded-lg bg-sky-600 px-3.5 py-2 font-medium text-white hover:bg-sky-700">Request a demo</a>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 -z-10 bg-gradient-to-b from-sky-50 to-white" />
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 md:grid-cols-2 md:py-28">
        <div>
          <span className="inline-block rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-700">
            For towns, harbors &amp; waterfronts
          </span>
          <h1 className="mt-5 text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
            The modern way to run a municipal harbor.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-slate-600">
            HarborMaster puts your moorings, permits, and applications on one interactive
            map — the harbor your boaters and your office actually want to use. No more
            spreadsheets or paper waitlists.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href={DEMO_MAILTO} className="rounded-lg bg-sky-600 px-5 py-3 font-medium text-white shadow-sm hover:bg-sky-700">
              Request a demo
            </a>
            <Link to="/login" className="rounded-lg border border-slate-300 px-5 py-3 font-medium text-slate-700 hover:bg-slate-50">
              Sign in
            </Link>
          </div>
        </div>
        <HarborArt />
      </div>
    </section>
  );
}

// A self-contained SVG "harbor map" — water, a dashed boundary, restricted zone, and
// mooring pins. No external images (keeps the page fast and offline-safe).
function HarborArt() {
  return (
    <div className="relative">
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
        <svg viewBox="0 0 400 280" className="h-auto w-full rounded-xl" role="img" aria-label="Harbor map illustration">
          <rect width="400" height="280" fill="#e0f2fe" />
          {[40, 90, 140, 190, 240].map((y) => (
            <path key={y} d={`M0 ${y} q 50 -10 100 0 t 100 0 t 100 0 t 100 0`} fill="none" stroke="#bae6fd" strokeWidth="2" />
          ))}
          {/* land */}
          <path d="M0 0 H400 V40 q-120 30 -200 5 T0 60 Z" fill="#fef3c7" opacity="0.7" />
          {/* harbor boundary */}
          <path d="M70 90 H330 V210 H70 Z" fill="#0284c7" fillOpacity="0.07" stroke="#0284c7" strokeWidth="2.5" strokeDasharray="2 0" />
          {/* restricted area */}
          <rect x="250" y="110" width="60" height="50" fill="#dc2626" fillOpacity="0.18" stroke="#dc2626" strokeWidth="1.5" />
          {/* moorings */}
          {[
            [110, 130, true], [150, 170, false], [120, 195, true], [200, 140, true],
            [185, 185, false], [225, 195, true], [95, 160, false],
          ].map(([x, y, occ], i) => (
            <circle key={i} cx={x as number} cy={y as number} r="6" fill={occ ? "#0284c7" : "#ffffff"} stroke="#0284c7" strokeWidth="2" />
          ))}
        </svg>
      </div>
      <div className="absolute -bottom-4 -left-4 hidden rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-lg sm:block">
        <div className="font-semibold">🛥 Sea Breeze</div>
        <div className="text-slate-500">Permit #PT-2026-014</div>
      </div>
    </div>
  );
}

const FEATURES = [
  {
    icon: MapIcon,
    title: "Interactive harbor map",
    body: "Draw your harbor boundaries, restricted areas, and every mooring on a live map — street or satellite. Adjust points by dragging or exact lat/long.",
  },
  {
    icon: DocIcon,
    title: "Online mooring applications",
    body: "Boaters apply for a spot in minutes. Your harbor master reviews on a map, moves or proposes a location, and issues a permit — all in one place.",
  },
  {
    icon: PinIcon,
    title: "Permits at a glance",
    body: "Every assigned mooring shows its vessel, permit holder, and permit number. Click any pin to see who's where; staff see the full record.",
  },
];

function Features() {
  return (
    <section id="features" className="mx-auto max-w-6xl px-6 py-20">
      <h2 className="text-center text-3xl font-bold tracking-tight">Everything your harbor office needs</h2>
      <p className="mx-auto mt-3 max-w-2xl text-center text-slate-600">
        Replace the binder, the spreadsheet, and the phone tag with one shared source of truth.
      </p>
      <div className="mt-12 grid gap-8 sm:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-2xl border border-slate-200 p-6">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-100 text-sky-700">
              <f.icon />
            </div>
            <h3 className="mt-4 text-lg font-semibold">{f.title}</h3>
            <p className="mt-2 text-slate-600">{f.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

const STEPS = [
  ["Map your harbor", "Define harbors, restricted zones, and moorings — by drawing on the map or entering exact coordinates."],
  ["Open applications", "Boaters request a mooring online with their vessel details. Your office is notified instantly."],
  ["Review & assign", "Approve, move, or propose a location, add a permit number — and it's live on the public map."],
];

function HowItWorks() {
  return (
    <section id="how" className="bg-slate-50 py-20">
      <div className="mx-auto max-w-6xl px-6">
        <h2 className="text-center text-3xl font-bold tracking-tight">From paper to live map in three steps</h2>
        <div className="mt-12 grid gap-8 sm:grid-cols-3">
          {STEPS.map(([title, body], i) => (
            <div key={title} className="relative rounded-2xl bg-white p-6 shadow-sm">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-600 font-bold text-white">{i + 1}</div>
              <h3 className="mt-4 text-lg font-semibold">{title}</h3>
              <p className="mt-2 text-slate-600">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const POINTS = [
  ["Your town, your brand", "Each municipality gets its own domain, name, and colors — boaters see your harbor, not ours."],
  ["Secure by design", "Role-based sign-in for staff and boaters, isolated per municipality, with an audit trail on admin changes."],
  ["The map is the source of truth", "Placement is validated server-side — inside approved waters, clear of restricted areas and other moorings."],
  ["No spreadsheets", "Applications, permits, ownership, and the waitlist live in one system everyone can see."],
];

function ForMunicipalities() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-20">
      <h2 className="text-3xl font-bold tracking-tight">Built for municipalities</h2>
      <div className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2">
        {POINTS.map(([title, body]) => (
          <div key={title} className="flex gap-4">
            <CheckIcon />
            <div>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 text-slate-600">{body}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function FinalCTA() {
  return (
    <section className="bg-sky-600">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-6 py-16 text-center">
        <h2 className="text-3xl font-bold tracking-tight text-white">Bring your harbor online.</h2>
        <p className="max-w-xl text-sky-100">
          We'll set up your municipality, map your harbor, and have you taking applications in days.
        </p>
        <a href={DEMO_MAILTO} className="rounded-lg bg-white px-6 py-3 font-medium text-sky-700 hover:bg-sky-50">
          Request a demo
        </a>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-slate-100">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-10 text-sm text-slate-500 sm:flex-row">
        <Wordmark className="text-slate-700" />
        <span>Municipal harbor &amp; mooring management.</span>
        <span>© {new Date().getFullYear()} HarborMaster</span>
      </div>
    </footer>
  );
}

/* ---------- inline icons ---------- */
function MapIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" /><path d="M9 4v14" /><path d="M15 6v14" />
    </svg>
  );
}
function DocIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z" /><path d="M14 3v6h6" /><path d="M8 13h8" /><path d="M8 17h5" />
    </svg>
  );
}
function PinIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" className="mt-0.5 shrink-0 text-sky-600" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="m20 6-11 11-5-5" />
    </svg>
  );
}
