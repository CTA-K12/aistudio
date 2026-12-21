import { test, expect } from "./fixtures";

/**
 * E2E guard: landing-page sign-in goes straight to the configured identity
 * provider — always-run, CI-safe, provider-agnostic.
 *
 * The server configures exactly one provider from AUTH_PROVIDER: `cognito`
 * (default) or `google` (direct Workspace sign-in, no Cognito). The landing
 * page asks /api/auth/providers which one, then signs in directly, skipping
 * NextAuth's picker page. This spec drives that real click and stops the
 * browser at the provider's door: the navigation to the external authorize
 * URL is intercepted and aborted, so it never touches Google or Cognito.
 */

test.describe("Sign-in — configured identity provider (always-run)", () => {
  test("exactly one provider is configured", async ({ request }) => {
    const res = await request.get("/api/auth/providers");
    expect(res.ok()).toBe(true);
    const providers = (await res.json()) as Record<string, unknown>;
    const ids = Object.keys(providers);
    expect(ids).toHaveLength(1);
    expect(["cognito", "google"]).toContain(ids[0]);
  });

  test("Sign in button goes directly to the provider's authorize endpoint", async ({
    page,
    request,
  }) => {
    const providers = (await (await request.get("/api/auth/providers")).json()) as Record<
      string,
      unknown
    >;
    const providerId = Object.keys(providers)[0];

    // Capture (and abort) the first navigation that leaves the app. Other
    // off-origin requests (fonts, images) are aborted too; the page does not
    // need them for this check.
    const appHost = new URL(test.info().project.use.baseURL ?? "http://localhost:3000").host;
    let authorizeUrl: URL | null = null;
    await page.route(
      (url) => url.host !== appHost,
      async (route) => {
        if (route.request().isNavigationRequest() && !authorizeUrl) {
          authorizeUrl = new URL(route.request().url());
        }
        await route.abort();
      }
    );

    await page.goto("/");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect.poll(() => authorizeUrl?.toString() ?? null, { timeout: 15_000 }).not.toBeNull();

    const url = authorizeUrl as unknown as URL;
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")?.endsWith(`/api/auth/callback/${providerId}`)).toBe(
      true
    );

    if (providerId === "google") {
      expect(url.hostname).toBe("accounts.google.com");
      // No forced prompt: consent is shown once, then a user already signed
      // in to Google goes straight through.
      expect(url.searchParams.get("prompt")).toBeNull();
      expect(url.searchParams.get("scope")).toBe("openid email profile");
    }
  });
});
