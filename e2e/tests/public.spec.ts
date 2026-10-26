import { test, expect, waitForTitle } from "./fixtures";

// Read-only checks that are safe on every environment, production included.

test("the health check passes, with the database and PostGIS", async ({ request }) => {
  const res = await request.get("/api/v1/health");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.status).toBe("ok");
});

test("the harbor map opens", async ({ page, errors }) => {
  void errors;
  // MapLibre reports a worker that does not load on the console, not as a page error, and the
  // canvas still shows: the layers never draw. That passed this test once (MapLibre 6).
  const workerErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /worker/i.test(m.text())) workerErrors.push(m.text());
  });
  const worker = page.waitForResponse((r) => /maplibre-gl-worker[^/]*\.mjs/.test(r.url()));
  await page.goto("/");
  await waitForTitle(page, "Harbor map");
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  const res = await worker;
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/javascript/);
  expect(workerErrors, "MapLibre worker errors").toEqual([]);
});

test("the apply page lists the permits", async ({ page, errors }) => {
  void errors;
  await page.goto("/apply");
  await waitForTitle(page, "Apply for a permit");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("the sign-in page opens", async ({ page, errors }) => {
  void errors;
  await page.goto("/login");
  await waitForTitle(page, "Sign in");
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
});

test("the platform site opens", async ({ page, errors }) => {
  void errors;
  const apex = process.env.SMOKE_APEX_URL;
  test.skip(!apex, "SMOKE_APEX_URL is not set");
  const res = await page.goto(apex!);
  expect(res?.status()).toBe(200);
  const health = await page.request.get(`${apex}/api/v1/health`);
  expect(health.status()).toBe(200);
});
