// Capture the actual app with fictional API responses. Never writes to a backend.
// Run a local Vite server first. Requires Playwright and an installed Chromium.
// PRODUCT_PREVIEW_URL, PLAYWRIGHT_MODULE, and CHROMIUM_PATH are optional overrides.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const path = require("node:path");
const fs = require("node:fs");
const base = process.env.PRODUCT_PREVIEW_URL || "http://127.0.0.1:5179";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Capture only from a local app.");
const output = path.resolve(__dirname, "../web/public/product");
const fc = (features) => ({ type: "FeatureCollection", features });
const polygon = (coords, properties = {}) => ({
  type: "Feature",
  properties,
  geometry: { type: "Polygon", coordinates: [coords] },
});
const apps = ["Alex Morgan", "Jordan Lee", "Casey Taylor", "Sam Rivera"].map(
  (name, i) => ({
    id: `app-${i}`,
    kind: i < 2 ? "point" : "",
    status: i === 1 ? "under_review" : "submitted",
    reference: `2026-00${41 + i}`,
    applicantName: name,
    applicantEmail: `resident${i + 1}@example.com`,
    permitTypeName: i < 2 ? "Seasonal mooring" : "Kayak storage",
    vessel:
      i < 2
        ? {
            name: ["Sea Breeze", "Windward"][i],
            type: "Sailboat",
            loaFt: 28 + i * 4,
          }
        : undefined,
    fieldValues: {},
  }),
);
const invoices = apps.map((a, i) => ({
  id: `inv-${i}`,
  reference: `2026-00${41 + i}`,
  status: i % 2 ? "open" : "paid",
  memo: a.permitTypeName,
  issuedAt: "2026-05-01T12:00:00Z",
  paidAt: i % 2 ? null : "2026-05-02T12:00:00Z",
  totalCents: i < 2 ? 45000 : 12500,
  balanceCents: i % 2 ? (i < 2 ? 45000 : 12500) : 0,
  // Invoice 0 belongs to the signed-in person: the personal page shows only your own invoice.
  holderUserId: i === 0 ? "demo-admin" : `user-${i}`,
  holderName: i === 0 ? "Harbor Office" : a.applicantName,
  holderEmail: i === 0 ? "staff@example.com" : a.applicantEmail,
  payments: [],
  payable: false,
  charges: [
    {
      id: `charge-${i}`,
      kind: "permit_fee",
      description: a.permitTypeName,
      amountCents: i < 2 ? 45000 : 12500,
      glCode: i < 2 ? "4000-MOORING" : "4200-KAYAK",
      status: i % 2 ? "owed" : "paid",
      createdAt: "2026-05-01T12:00:00Z",
    },
  ],
}));
const data = {
  "/tenant": {
    slug: "demo",
    name: "Demo Harbor",
    theme: { primaryColor: "#0284c7" },
  },
  "/auth/me": {
    id: "demo-admin",
    email: "staff@example.com",
    displayName: "Harbor Office",
    role: "admin",
    realm: "tenant",
    emailVerified: true,
    isPlatformAdmin: false,
  },
  "/auth/csrf": { token: "screenshot-only" },
  "/auth/memberships": {
    identity: { displayName: "Harbor Office", email: "staff@example.com" },
    municipalities: [],
    isPlatformAdmin: false,
  },
  "/me/action-items": { items: [], count: 0 },
  "/admin/action-items": { items: [], count: 0 },
  "/me/inbox/count": { unread: 0, capped: false },
  "/admin/inbox/count": { unread: 0, capped: false },
  "/me/account": {
    unbilledCents: 0,
    unbilledCount: 0,
    lines: [],
    dueCents: 0,
    openInvoiceCount: 0,
  },
  "/apply/permit-types": [
    {
      id: "mooring",
      name: "Seasonal mooring",
      slug: "seasonal-mooring",
      priceCents: 45000,
      billingPeriod: "seasonal",
      spatialMode: "mooring",
      requiresVessel: true,
      pricingMode: "flat",
      waitlistMode: "none",
      capacityMode: "unlimited",
      available: null,
      soldOut: false,
      state: "open",
      fields: [],
    },
  ],
  "/apply/permit-types/mooring/quote": { feeCents: 45000 },
  "/profile-fields": { fields: [], builtInFields: [] },
  "/me/profile": { fields: [], values: {} },
  "/vessel-types": [],
  "/insurance-policies/mine": [],
  "/inventory/available": [],
  "/vessels/mine": [],
  "/admin/applications": apps,
  "/admin/applications/open-count": { count: 4 },
  "/admin/permits/pending-count": { count: 0 },
  "/admin/permit-types": [
    { id: "mooring", name: "Seasonal mooring", fields: [] },
    { id: "kayak", name: "Kayak storage", fields: [] },
  ],
  "/admin/invoices": invoices,
  "/admin/permits": [],
  "/admin/charges": [],
  "/admin/gl-codes": [
    {
      id: "gl-1",
      code: "4000-MOORING",
      description: "Mooring permits",
      active: true,
    },
  ],
  "/admin/harbor/users": apps.map((a, i) => ({
    id: `user-${i}`,
    displayName: a.applicantName,
    email: a.applicantEmail,
  })),
  "/invoices/inv-0": invoices[0],
  "/map": {
    // Gloucester's inner harbor (Massachusetts).
    settings: {
      centerLng: -70.661,
      centerLat: 42.606,
      defaultZoom: 14,
      defaultReservedRadiusM: 12,
      ownershipVisibility: "public",
      hasDepthSurvey: false,
      hasSonarSurvey: false,
    },
    harbors: fc([]),
    approvedWaters: fc([]),
    restrictedAreas: fc([]),
    mooringFields: fc([
      polygon(
        [
          [-70.667, 42.6065],
          [-70.6605, 42.6095],
          [-70.6572, 42.6045],
          [-70.6618, 42.6008],
          [-70.667, 42.6065],
        ],
        { name: "Mooring field" },
      ),
    ]),
    moorings: fc(
      Array.from({ length: 15 }, (_, i) => ({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [
            -70.6654 + (i % 5) * 0.0014 + Math.floor(i / 5) * 0.0005,
            42.6066 - Math.floor(i / 5) * 0.0018,
          ],
        },
        properties: {
          id: `mooring-${i}`,
          status: i % 7 === 0 ? "available" : "assigned",
          permitNumber: `M-${String(i + 1).padStart(3, "0")}`,
          vesselName: ["Sea Breeze", "Windward", "Compass Rose"][i % 3],
          radiusM: 12,
        },
      })),
    ),
    eelgrass: fc([]),
    mooringBlocks: fc([]),
  },
};
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--enable-webgl",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 800 },
      deviceScaleFactor: 1,
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") console.error(msg.text());
    });
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    await page.route("**/api/v1/**", (route) => {
      const key = new URL(route.request().url()).pathname.replace(
        "/api/v1",
        "",
      );
      if (route.request().method() !== "GET") return route.abort();
      if (!(key in data)) console.error("no fixture for", key);
      return route.fulfill({
        status: key in data ? 200 : 404,
        contentType: "application/json",
        body: JSON.stringify(data[key] ?? {}),
      });
    });
    for (const [name, url, ready] of [
      ["harbor", "/", "Demo Harbor"],
      ["applications", "/admin/permits", "Alex Morgan"],
      ["payments", "/admin/permits?tab=payments", "Invoices"],
      ["invoice", "/invoices/inv-0", "Invoice 2026-0041"],
    ]) {
      await page.goto(base + url);
      await page.getByText(ready, { exact: true }).first().waitFor();
      await page.waitForLoadState("networkidle");
      if (name === "harbor") {
        await page.locator(".maplibregl-canvas").waitFor();
        await page.getByTitle("Toggle satellite view").waitFor();
        // Let the WebGL render complete after the tile and font requests finish.
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      }
      await page.screenshot({
        path: path.join(output, name + ".jpg"),
        type: "jpeg",
        quality: 90,
      });
    }
    if (errors.length) throw Error(errors.join("\n"));
    console.log("Captured four actual app screens with fictional records.");
  } finally {
    await browser.close();
  }
})();
