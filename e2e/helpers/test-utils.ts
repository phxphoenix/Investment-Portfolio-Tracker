import AxeBuilder from "@axe-core/playwright";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

export interface DesignTokenSnapshot {
  theme: string | null;
  uiBg: string;
  uiSurface: string;
  uiText: string;
  uiPrimary: string;
  uiBorder: string;
  bodyBg: string;
  bodyColor: string;
}

/**
 * Waits for web fonts to finish loading without arbitrary timeouts.
 */
export async function waitForFontsAndReady(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(async () => {
    if (document.fonts && "ready" in document.fonts) {
      await document.fonts.ready;
    }
  });
}

/**
 * Enforces zero unintended horizontal page overflow at the active viewport.
 */
export async function assertNoHorizontalOverflow(
  page: Page,
  label: string
): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected on ${label}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

/**
 * Runs @axe-core/playwright WCAG 2.1 AA audit and asserts zero critical/serious violations.
 */
export async function assertWcagAA(page: Page, label: string): Promise<void> {
  await page.evaluate(async () => {
    const anims = document.getAnimations().filter((anim) => {
      const timing = anim.effect?.getComputedTiming();
      return !timing || timing.iterations !== Infinity;
    });
    await Promise.allSettled(anims.map((anim) => anim.finished));
  });

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  const blocking = results.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious"
  );

  const summary = blocking.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map((node) => node.target.join(" ")),
  }));

  expect(
    summary,
    `WCAG 2.1 AA blocking violations on ${label}: ${JSON.stringify(summary, null, 2)}`
  ).toEqual([]);
}

/**
 * Reads computed Layer 1 design tokens from :root / documentElement and body.
 */
export async function readDesignTokens(
  page: Page
): Promise<DesignTokenSnapshot> {
  return page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    return {
      theme: document.documentElement.getAttribute("data-theme"),
      uiBg: rootStyle.getPropertyValue("--ui-bg").trim(),
      uiSurface: rootStyle.getPropertyValue("--ui-surface").trim(),
      uiText: rootStyle.getPropertyValue("--ui-text").trim(),
      uiPrimary: rootStyle.getPropertyValue("--ui-primary").trim(),
      uiBorder: rootStyle.getPropertyValue("--ui-border").trim(),
      bodyBg: bodyStyle.backgroundColor,
      bodyColor: bodyStyle.color,
    };
  });
}

/**
 * Checks whether a live PostgreSQL database is connected to the running app.
 */
export async function isDatabaseReady(
  request: APIRequestContext
): Promise<boolean> {
  if (process.env.E2E_DATABASE_READY === "true") {
    return true;
  }
  try {
    const response = await request.get("/api/health");
    if (response.status() !== 200) return false;
    const body = (await response.json().catch(() => null)) as {
      ok?: boolean;
      db?: string;
    } | null;
    return body?.ok === true && body?.db === "up";
  } catch {
    return false;
  }
}

/**
 * Authenticates a user through the /login UI form using accessible labels.
 */
export async function loginViaUi(
  page: Page,
  email: string,
  password: string
): Promise<void> {
  await page.goto("/login");
  await waitForFontsAndReady(page);
  await page.getByLabel("Email Address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign In to Portfolio" }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}
