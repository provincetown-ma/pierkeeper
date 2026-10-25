import { test, expect, waitForTitle } from "./fixtures";

// A resident's main pages, signed in with a staging-only test account. Read-only: nothing is
// created, paid or sent. Never runs on production (the workflow does not pass the account).
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;

test.describe("signed in", () => {
  test.skip(!email || !password, "SMOKE_EMAIL and SMOKE_PASSWORD are not set");

  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email!);
    await page.getByLabel("Password").fill(password!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).not.toHaveURL(/\/login/);
  });

  for (const [path, title] of [
    ["/account", "My account"],
    ["/applications", "My permits & applications"],
    ["/account/vessels", "My vessels"],
    ["/account/payments", "Payments"],
    ["/account/messages", /./],
  ] as const) {
    test(`${path} opens`, async ({ page, errors }) => {
      void errors;
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await waitForTitle(page, title);
      await expect(page.getByRole("main").or(page.locator("#root"))).toBeVisible();
    });
  }
});
