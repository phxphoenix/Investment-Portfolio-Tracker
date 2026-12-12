import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertWcagAA,
  isDatabaseReady,
  loginViaUi,
  readDesignTokens,
  waitForFontsAndReady,
} from "./helpers/test-utils";

const PUBLIC_ROUTES = [
  { path: "/login", heading: /Multi-broker clarity/i },
  { path: "/register", heading: /Multi-broker clarity/i },
] as const;

const PROTECTED_ROUTES = [
  "/",
  "/holdings",
  "/ledger",
  "/import-export",
  "/instruments",
  "/settings/security",
] as const;

test.describe("Multi-Viewport Visual Parity, Design Tokens & WCAG 2.1 AA", () => {
  for (const route of PUBLIC_ROUTES) {
    test(`zero horizontal overflow, Light/Dark token parity, and WCAG 2.1 AA on ${route.path}`, async ({
      page,
    }, testInfo) => {
      await page.goto(route.path);
      await waitForFontsAndReady(page);

      await expect(
        page.getByRole("heading", { level: 1, name: route.heading })
      ).toBeVisible();

      // 1. Default Dark polarity checks
      const darkTokens = await readDesignTokens(page);
      expect(darkTokens.theme).toBe("dark");
      expect(darkTokens.uiBg.length).toBeGreaterThan(0);
      expect(darkTokens.uiSurface.length).toBeGreaterThan(0);
      expect(darkTokens.uiText.length).toBeGreaterThan(0);
      expect(darkTokens.uiPrimary.length).toBeGreaterThan(0);
      expect(darkTokens.uiBorder.length).toBeGreaterThan(0);

      await assertNoHorizontalOverflow(
        page,
        `${route.path} [${testInfo.project.name} / dark]`
      );
      await assertWcagAA(
        page,
        `${route.path} [${testInfo.project.name} / dark]`
      );

      // 2. Toggle to Light polarity and verify computed tokens + body surface update
      const toLightButton = page.getByRole("button", {
        name: /Switch to light theme/i,
      });
      await expect(toLightButton).toBeVisible();
      await toLightButton.click();

      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-theme-switching",
        "true"
      );
      const lightTokens = await readDesignTokens(page);
      expect(lightTokens.theme).toBe("light");
      expect(lightTokens.uiBg).not.toBe(darkTokens.uiBg);
      expect(lightTokens.uiText).not.toBe(darkTokens.uiText);
      expect(lightTokens.uiPrimary).not.toBe(darkTokens.uiPrimary);
      expect(lightTokens.bodyBg).not.toBe(darkTokens.bodyBg);
      expect(lightTokens.bodyColor).not.toBe(darkTokens.bodyColor);

      await assertNoHorizontalOverflow(
        page,
        `${route.path} [${testInfo.project.name} / light]`
      );
      await assertWcagAA(
        page,
        `${route.path} [${testInfo.project.name} / light]`
      );

      // 3. Toggle back to Dark polarity
      const toDarkButton = page.getByRole("button", {
        name: /Switch to dark theme/i,
      });
      await expect(toDarkButton).toBeVisible();
      await toDarkButton.click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-theme-switching",
        "true"
      );
      await assertWcagAA(
        page,
        `${route.path} [${testInfo.project.name} / dark-restored]`
      );
    });
  }

  test("mobile ergonomics: >= 44px touch targets and >= 16px form inputs on /login", async ({
    page,
  }, testInfo) => {
    await page.goto("/login");
    await waitForFontsAndReady(page);

    // Verify all visible text/email/password inputs use >= 16px font-size to prevent iOS focus zoom
    const inputFontSizes = await page.evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll<HTMLInputElement>("input, select, textarea")
      ).filter((el) => el.offsetParent !== null);
      return inputs.map((el) => ({
        name: el.name || el.id,
        fontSize: parseFloat(getComputedStyle(el).fontSize),
        height: el.getBoundingClientRect().height,
      }));
    });

    expect(inputFontSizes.length).toBeGreaterThan(0);
    for (const input of inputFontSizes) {
      expect(
        input.fontSize,
        `Input "${input.name}" on ${testInfo.project.name} must be >= 16px`
      ).toBeGreaterThanOrEqual(16);
      expect(
        input.height,
        `Input "${input.name}" on ${testInfo.project.name} must be >= 44px tall`
      ).toBeGreaterThanOrEqual(44);
    }

    // Verify primary submit button meets 44px touch-target minimum
    const submitBtn = page.getByRole("button", {
      name: /Sign In to Portfolio/i,
    });
    const box = await submitBtn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });

  test("keyboard focus navigation and accessible tab switching between Sign In and Register", async ({
    page,
  }) => {
    await page.goto("/login");
    await waitForFontsAndReady(page);

    const registerTab = page.getByRole("tab", { name: /Register/i });
    const signInTab = page.getByRole("tab", { name: /Sign In/i });

    await expect(signInTab).toHaveAttribute("aria-selected", "true");
    await expect(registerTab).toHaveAttribute("aria-selected", "false");

    await registerTab.focus();
    await expect(registerTab).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(registerTab).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("heading", { level: 2, name: /Create/i })
    ).toBeVisible();
  });

  test("authenticated routes pass overflow, Light/Dark parity, and WCAG 2.1 AA when DB & credentials are available", async ({
    page,
    request,
  }, testInfo) => {
    const dbReady = await isDatabaseReady(request);
    const email = process.env.E2E_AUTH_EMAIL;
    const password = process.env.E2E_AUTH_PASSWORD;

    test.skip(
      !dbReady || !email || !password,
      "Skipped: requires live PostgreSQL + E2E_AUTH_EMAIL / E2E_AUTH_PASSWORD"
    );

    await loginViaUi(page, email!, password!);

    for (const routePath of PROTECTED_ROUTES) {
      await page.goto(routePath);
      await waitForFontsAndReady(page);

      await assertNoHorizontalOverflow(
        page,
        `${routePath} [${testInfo.project.name} / dark]`
      );
      await assertWcagAA(
        page,
        `${routePath} [${testInfo.project.name} / dark]`
      );

      // Toggle Light theme and re-verify
      const toLight = page.getByRole("button", {
        name: /Switch to light theme/i,
      });
      if (await toLight.isVisible()) {
        await toLight.click();
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "light"
        );
        await expect(page.locator("html")).not.toHaveAttribute(
          "data-theme-switching",
          "true"
        );
        await assertNoHorizontalOverflow(
          page,
          `${routePath} [${testInfo.project.name} / light]`
        );
        await assertWcagAA(
          page,
          `${routePath} [${testInfo.project.name} / light]`
        );

        const toDark = page.getByRole("button", {
          name: /Switch to dark theme/i,
        });
        await toDark.click();
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "dark"
        );
        await expect(page.locator("html")).not.toHaveAttribute(
          "data-theme-switching",
          "true"
        );
      }
    }
  });
});
