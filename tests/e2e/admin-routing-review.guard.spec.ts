import { expect, test } from "./fixtures";

/**
 * Routing Review (fork): the admin page that lists Nexus routing decisions
 * and staff feedback must never render for a signed-out visitor.
 */
test.describe("Routing review admin guard", () => {
  test("redirects unauthenticated callers before rendering routing data", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/admin/routing");
    await expect(page).toHaveURL(/\/api\/auth\/signin/);
    await expect(page.getByTestId("routing-review-table")).not.toBeVisible();
  });
});
