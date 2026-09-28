import { useState } from "react";
import { Link } from "react-router-dom";
import { usePageTitle } from "../usePageTitle";
import "./Landing.css";

const DEMO_MAILTO =
  "mailto:inquiry@harbormaster.boats?subject=HarborMaster%20demo&body=Municipality%3A%0AHarbor%3A%0AWhat%20would%20you%20like%20to%20improve%3F%0A";
const VIEWS = ["Harbor map", "Applications", "Payments"] as const;
type View = (typeof VIEWS)[number];

function Arrow() {
  return <span aria-hidden="true">↗</span>;
}
function Mark() {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M16 5v20M10 12h12M5 19c0 7 11 9 11 9s11-2 11-9M5 19l-2 4m24-4 2 4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="16" cy="5" r="3" fill="currentColor" />
    </svg>
  );
}
function Brand() {
  return (
    <span className="landing-brand">
      <Mark />
      HarborMaster<span className="brand-dot">.</span>
    </span>
  );
}
function DemoLink({ light = false }: { light?: boolean }) {
  return (
    <a
      className={`landing-button${light ? " landing-button-light" : ""}`}
      href={DEMO_MAILTO}
    >
      Request a demo <Arrow />
    </a>
  );
}

export default function Landing() {
  usePageTitle("Municipal harbor & mooring management");
  return (
    <div className="landing">
      <a className="landing-skip" href="#main">
        Skip to content
      </a>
      <header className="landing-nav landing-container">
        <a href="#" aria-label="HarborMaster home">
          <Brand />
        </a>
        <nav aria-label="Main navigation">
          <a className="landing-nav-section" href="#product">
            The platform
          </a>
          <a className="landing-nav-section" href="#municipalities">
            For municipalities
          </a>
          <Link to="/login">Sign in</Link>
          <DemoLink />
        </nav>
      </header>
      <main id="main">
        <section className="landing-hero landing-container">
          <div className="hero-copy">
            <p className="landing-eyebrow">
              <span className="status-dot" /> BUILT FOR MUNICIPAL WATERFRONTS
            </p>
            <h1>
              A clearer view.
              <br />A better-run <span>harbor.</span>
            </h1>
            <p className="hero-description">
              Moorings, permits, applications, and payments. Give your office
              one place to manage the waterfront—and your residents an easier
              way to use it.
            </p>
            <div className="hero-actions">
              <DemoLink />
              <a className="landing-text-link" href="#product">
                Explore the platform <span aria-hidden="true">↓</span>
              </a>
            </div>
            <p className="hero-note">
              Your municipality. Your branding. One connected workspace.
            </p>
          </div>
          <div className="hero-coordinate" aria-hidden="true">
            <span>OFFICE ↔ WATERFRONT</span>
            <span>ONE SHARED VIEW</span>
          </div>
          <ProductPreview />
        </section>
        <section
          className="landing-scope"
          aria-label="Supported waterfront services"
        >
          <div className="landing-container">
            <p>
              ONE PLATFORM.
              <br />
              <strong>YOUR WHOLE WATERFRONT.</strong>
            </p>
            <span>Mooring permits</span>
            <span>Kayak storage</span>
            <span>Waitlists</span>
            <span>Vessel records</span>
            <span>Online payments</span>
          </div>
        </section>
        <section id="product" className="landing-container landing-section">
          <div className="section-intro">
            <p className="landing-eyebrow">LESS ADMIN. MORE VISIBILITY.</p>
            <h2>
              Everything connected.
              <br />
              <span>Every record in its place.</span>
            </h2>
            <p>
              Move from scattered records to a shared view of your harbor. Find
              the application, vessel, permit, and payment together.
            </p>
          </div>
          <div className="landing-feature-grid">
            <article className="feature-map">
              <div className="feature-number">01 / KNOW YOUR HARBOR</div>
              <h3>
                Every mooring.
                <br />
                The full picture.
              </h3>
              <p>
                See assigned locations, harbor boundaries, and restricted
                waters. Open a mooring to find its permit and vessel details.
              </p>
              <div className="map-detail-art" aria-hidden="true">
                <div className="detail-orbit orbit-one" />
                <div className="detail-orbit orbit-two" />
                <div className="detail-point">M–042</div>
                <div className="detail-label">
                  <span className="status-dot" /> Assigned mooring
                  <span>Sea Breeze · 28 ft</span>
                </div>
                <span className="detail-map-label">HARBOR BOUNDARY</span>
              </div>
            </article>
            <article className="feature-review">
              <div className="feature-number">02 / KEEP WORK MOVING</div>
              <h3>
                From application
                <br />
                to assigned permit.
              </h3>
              <p>
                Review requests, manage waitlists, and keep messages with the
                application. Give residents a clear view of their progress.
              </p>
              <div
                className="workflow-art"
                aria-label="Example application workflow"
              >
                {["Application received", "Staff review", "Permit issued"].map(
                  (step, i) => (
                    <div key={step}>
                      <span>{i === 2 ? "✓" : `0${i + 1}`}</span>
                      <strong>{step}</strong>
                      <small>
                        {
                          [
                            "Vessel details attached",
                            "One shared record",
                            "Ready for the season",
                          ][i]
                        }
                      </small>
                    </div>
                  ),
                )}
              </div>
            </article>
            <article className="feature-payments">
              <div>
                <div className="feature-number">03 / SIMPLIFY PAYMENTS</div>
                <h3>
                  Town revenue.
                  <br />
                  Straight to the town.
                </h3>
                <p>
                  Residents pay invoices online. Payments settle to the
                  municipality’s connected bank account, with charges organized
                  by your GL codes.
                </p>
              </div>
              <div
                className="payment-art"
                aria-label="Illustrative paid invoice"
              >
                <div className="receipt-top">
                  <Mark />
                  <span>
                    HARBOR PERMIT<small>Example invoice</small>
                  </span>
                  <span className="paid-pill">Paid</span>
                </div>
                <div className="receipt-amount">
                  $450<span>.00</span>
                </div>
                <div className="receipt-line">
                  <span>Seasonal mooring permit</span>
                  <strong>$450.00</strong>
                </div>
                <div className="receipt-line">
                  <span>Balance due</span>
                  <strong>$0.00</strong>
                </div>
                <div className="receipt-bottom">
                  ✓ Payment recorded against the permit
                </div>
              </div>
            </article>
          </div>
        </section>
        <section id="municipalities" className="landing-municipalities">
          <div className="landing-container landing-section">
            <div className="municipal-heading">
              <div>
                <p className="landing-eyebrow">
                  FOR MUNICIPAL STAFF AND RESIDENTS
                </p>
                <h2>
                  A better day for your team.
                  <br />
                  <span>A simpler experience for residents.</span>
                </h2>
              </div>
              <Mark />
            </div>
            <div className="audience-grid">
              <article>
                <span className="audience-label">FOR YOUR HARBOR OFFICE</span>
                <h3>One place to get the work done.</h3>
                <p>
                  Review applications, find vessel records, manage permits, and
                  track payments without switching between separate systems.
                </p>
                <ul>
                  <li>Staff access based on assigned roles</li>
                  <li>Configurable permit types and application fields</li>
                  <li>A history of administrative changes</li>
                </ul>
              </article>
              <article>
                <span className="audience-label">FOR YOUR RESIDENTS</span>
                <h3>Your town. Your resident portal.</h3>
                <p>
                  Give residents a municipal portal with your branding. They can
                  apply, share documents, check progress, and pay their invoices
                  online.
                </p>
                <ul>
                  <li>Your municipality’s name, colors, and domain</li>
                  <li>Vessel and insurance records in one account</li>
                  <li>Application messages and status updates</li>
                </ul>
              </article>
            </div>
          </div>
        </section>
        <section className="landing-container landing-section landing-start">
          <div>
            <p className="landing-eyebrow">
              A PRACTICAL PATH TO GETTING STARTED
            </p>
            <h2>
              Your harbor.
              <br />
              <span>Set up your way.</span>
            </h2>
            <p>
              Start with a conversation about your waterfront, your current
              process, and the services your municipality offers.
            </p>
            <DemoLink />
          </div>
          <ol>
            {[
              [
                "Tell us about your waterfront",
                "Walk through your permits, mooring areas, and day-to-day work with us.",
              ],
              [
                "Configure your municipality",
                "Set up your branding, staff access, permit types, and harbor map.",
              ],
              [
                "Bring your community online",
                "Give residents a place to apply and your staff a place to manage the work.",
              ],
            ].map(([title, text], i) => (
              <li key={title}>
                <span>0{i + 1}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <section className="landing-container landing-faq">
          <p className="landing-eyebrow">A FEW USEFUL DETAILS</p>
          {[
            [
              "Can we use it for more than moorings?",
              "Yes. Configure permit types for services such as kayak storage and other waterfront permits. Each type can have its own fields, pricing, and location requirements.",
            ],
            [
              "Where do online payments go?",
              "Payments are processed through the municipality’s connected Stripe account and paid out to its bank account. Municipal permit revenue does not pass through a HarborMaster bank account.",
            ],
            [
              "Do residents need to contact the office to apply?",
              "Residents can submit applications, provide vessel information, and check application progress through the municipal portal. Staff manage reviews and follow-up messages in HarborMaster.",
            ],
          ].map(([q, a]) => (
            <details key={q}>
              <summary>
                {q}
                <span aria-hidden="true">+</span>
              </summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
        <section className="landing-cta">
          <div className="landing-container">
            <p className="landing-eyebrow">LET’S TAKE A LOOK AT YOUR HARBOR</p>
            <h2>
              Less paperwork.
              <br />
              More waterfront.
            </h2>
            <DemoLink light />
            <p>See how HarborMaster fits your municipality.</p>
            <div className="cta-rings" aria-hidden="true" />
          </div>
        </section>
      </main>
      <footer className="landing-container landing-footer">
        <Brand />
        <p>Built for the people who manage the waterfront.</p>
        <Link to="/login">
          Sign in <Arrow />
        </Link>
        <small>© {new Date().getFullYear()} HarborMaster</small>
      </footer>
    </div>
  );
}

function ProductPreview() {
  const [view, setView] = useState<View>("Harbor map");
  return (
    <div
      className="product-preview"
      aria-label="Interactive product illustration"
    >
      <div className="preview-top">
        <span className="preview-town">
          <Mark /> Northport Harbor{" "}
          <span className="preview-demo">PRODUCT PREVIEW · EXAMPLE DATA</span>
        </span>
        <span className="preview-avatar" aria-hidden="true">
          NH
        </span>
      </div>
      <div className="preview-layout">
        <div className="preview-sidebar">
          <p>WORKSPACE</p>
          {VIEWS.map((item, i) => (
            <button
              key={item}
              aria-pressed={view === item}
              onClick={() => setView(item)}
            >
              <span aria-hidden="true">{["⌖", "▤", "$ "][i]}</span>
              {item}
              <span className="sidebar-chevron" aria-hidden="true">
                ›
              </span>
            </button>
          ))}
          <div className="preview-season">
            <span className="status-dot" /> Your waterfront,
            <br />
            all in one place.
          </div>
        </div>
        <div className="preview-content" aria-live="polite">
          <div className="preview-heading">
            <div>
              <p>MUNICIPAL WORKSPACE</p>
              <h2>
                {view === "Harbor map"
                  ? "Your harbor, at a glance."
                  : view === "Applications"
                    ? "Every request, in view."
                    : "A clear record of every payment."}
              </h2>
            </div>
            <span className="preview-live">
              {view === "Harbor map" ? "Harbor overview" : "Example records"}
            </span>
          </div>
          {view === "Harbor map" ? (
            <HarborMap />
          ) : view === "Applications" ? (
            <PreviewRecords payments={false} />
          ) : (
            <PreviewRecords payments />
          )}
        </div>
      </div>
      <div className="preview-caption">
        <span>
          <span className="status-dot" /> Moorings, permits, and people.
          Connected.
        </span>
        <span>Illustrative product view</span>
      </div>
    </div>
  );
}

function HarborMap() {
  return (
    <div className="harbor-preview-map">
      <svg
        viewBox="0 0 920 430"
        role="img"
        aria-label="Illustrative harbor chart showing moorings, coastline, and a marked navigation channel"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <pattern
            id="landing-grid"
            width="46"
            height="43"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M46 0H0V43"
              fill="none"
              stroke="#b7cecc"
              strokeWidth=".5"
            />
          </pattern>
          <pattern
            id="landing-land"
            width="14"
            height="14"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="3" cy="3" r="1" fill="#c6cebb" />
          </pattern>
        </defs>
        <rect width="920" height="430" fill="#dfecea" />
        <rect width="920" height="430" fill="url(#landing-grid)" />
        {[0, 1, 2, 3].map((i) => (
          <path
            key={i}
            d={`M${90 + i * 42} -30 C${190 + i * 45} 90 ${90 + i * 60} 110 ${225 + i * 40} 190 S${540 + i * 60} 280 ${435 + i * 100} 470`}
            fill="none"
            stroke="#c5d9d6"
            strokeWidth="1.5"
          />
        ))}
        <path
          d="M0 0H250L236 40 187 67 175 110 202 151 193 187 231 223 266 241 278 287 243 311 185 290 137 243 112 192 61 174 0 186Z"
          fill="#f0efe3"
          stroke="#b8c5b7"
          strokeWidth="2"
        />
        <path
          d="M0 0H250L236 40 187 67 175 110 202 151 193 187 231 223 266 241 278 287 243 311 185 290 137 243 112 192 61 174 0 186Z"
          fill="url(#landing-land)"
        />
        <path
          d="M920 258L866 275 838 312 785 337 774 385 720 430H920Z"
          fill="#f0efe3"
          stroke="#b8c5b7"
          strokeWidth="2"
        />
        <path
          d="M36 -10L71 74 142 94 151 159 189 207 226 258"
          fill="none"
          stroke="#fff"
          strokeWidth="10"
        />
        <path
          d="M36 -10L71 74 142 94 151 159 189 207 226 258"
          fill="none"
          stroke="#cbd1c2"
          strokeWidth="2"
        />
        <path d="M0 122L145 130M72 75L155 20" stroke="#fff" strokeWidth="7" />
        <g fill="#d1d2c3" stroke="#b9c0b2">
          {[
            [80, 95],
            [102, 99],
            [105, 144],
            [118, 160],
            [146, 190],
            [168, 216],
            [49, 101],
            [76, 147],
          ].map(([x, y]) => (
            <rect
              key={x + ":" + y}
              x={x}
              y={y}
              width="14"
              height="10"
              rx="1"
              transform={`rotate(20 ${x} ${y})`}
            />
          ))}
        </g>
        <path
          d="M181 146L286 111M215 226L327 189"
          stroke="#879b91"
          strokeWidth="6"
        />
        <path
          d="M244 121l14 35m13-43 14 35m-11 59 14 35m13-43 14 35"
          stroke="#879b91"
          strokeWidth="4"
        />
        <path
          d="M365 58L729 100 758 256 449 309 309 206Z"
          fill="#7ca79f"
          fillOpacity=".07"
          stroke="#568b7f"
          strokeWidth="1.5"
          strokeDasharray="6 6"
        />
        <path
          d="M316 430L382 328 772 42"
          fill="none"
          stroke="#fff"
          strokeWidth="40"
          opacity=".45"
        />
        <path
          d="M316 430L382 328 772 42"
          fill="none"
          stroke="#739a9c"
          strokeWidth="1"
          strokeDasharray="9 8"
        />
        {Array.from({ length: 28 }, (_, i) => {
          const x = 370 + (i % 7) * 48 + (Math.floor(i / 7) % 2) * 18;
          const y = 105 + Math.floor(i / 7) * 45;
          return (
            <g key={i}>
              <circle
                cx={x}
                cy={y}
                r="13"
                fill="none"
                stroke="#84aaa1"
                strokeWidth=".8"
              />
              <circle
                cx={x}
                cy={y}
                r="4"
                fill={i % 6 === 0 ? "#f7faf7" : "#367868"}
                stroke="#367868"
                strokeWidth="1.5"
              />
            </g>
          );
        })}
        <circle cx="532" cy="150" r="21" fill="#e78953" opacity=".22" />
        <circle
          cx="532"
          cy="150"
          r="7"
          fill="#db642c"
          stroke="white"
          strokeWidth="3"
        />
        <g
          fill="#5b7875"
          fontFamily="sans-serif"
          fontSize="10"
          letterSpacing="3"
        >
          <text x="390" y="354">
            NORTHPORT HARBOR
          </text>
          <text x="51" y="51" fontSize="8">
            WATERFRONT
          </text>
          <text x="710" y="202" fontSize="8" transform="rotate(-38 710 202)">
            CHANNEL
          </text>
        </g>
        <g transform="translate(862 38)" fill="none" stroke="#315e5a">
          <path d="M0 0V38M-10 26L0 0 10 26" />
          <text y="-9" x="-4" fill="#315e5a" stroke="none" fontSize="11">
            N
          </text>
        </g>
      </svg>
      <div className="map-selected">
        <div>
          <span className="selected-id">M–042</span>
          <span className="paid-pill">Assigned</span>
        </div>
        <h3>Sea Breeze</h3>
        <p>28 ft sailing vessel</p>
        <div className="selected-bottom">
          <span>Seasonal mooring</span>
          <span>Permit linked</span>
        </div>
      </div>
      <div className="map-legend">
        <span>
          <i /> Assigned
        </span>
        <span>
          <i /> Available
        </span>
        <span className="map-scale">0 ─── 100 m</span>
      </div>
    </div>
  );
}
function PreviewRecords({ payments }: { payments: boolean }) {
  const records = payments
    ? [
        ["HM–1042", "Sea Breeze", "$450.00", "Paid"],
        ["HM–1043", "Windward", "$450.00", "Open"],
        ["HM–1044", "Kayak storage", "$125.00", "Paid"],
      ]
    : [
        [
          "Sea Breeze",
          "Mooring permit",
          "Vessel details received",
          "In review",
        ],
        ["Windward", "Mooring permit", "Application received", "Submitted"],
        ["Kayak storage", "Storage permit", "Permit issued", "Approved"],
      ];
  return (
    <div className="preview-records">
      <div className="records-summary">
        <span>{payments ? "INVOICE RECORDS" : "APPLICATION QUEUE"}</span>
        <strong>
          {payments ? "From invoice to receipt." : "Ready for your review."}
        </strong>
        <p>
          {payments
            ? "Track online and offline payments against each invoice."
            : "Keep applicant details, messages, and decisions together."}
        </p>
      </div>
      <div className="preview-table">
        <div className="preview-table-header">
          <span>{payments ? "Invoice" : "Application"}</span>
          <span>{payments ? "Description" : "Permit type"}</span>
          <span>{payments ? "Amount" : "Latest update"}</span>
          <span>Status</span>
        </div>
        {records.map(([name, type, detail, status]) => (
          <div className="preview-table-row" key={name}>
            <strong>{name}</strong>
            <span>{type}</span>
            <span>{detail}</span>
            <span>
              <b
                className={
                  status === "Paid" || status === "Approved"
                    ? "paid-pill"
                    : "review-pill"
                }
              >
                {status}
              </b>
            </span>
          </div>
        ))}
      </div>
      <p className="records-footnote">
        Example records · No live municipal data
      </p>
    </div>
  );
}
