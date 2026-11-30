import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openDesk, select } from './helpers';

// axe-core, WCAG 2.0/2.1 A and AA rules, light and dark (AC-W16, AC-W18).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const STORYBOOK = 'http://localhost:6106';

/** Switches theme and waits out the colour transition, so axe does not read colours mid-fade. */
async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
  await page.waitForTimeout(400);
}

async function violations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5),
  }));
}

for (const theme of ['light', 'dark'] as const) {
  test(`axe: the review desk has no violations (${theme})`, async ({ browser }) => {
    const { page, context } = await openDesk(browser, 'Axe');
    await setTheme(page, theme);
    await select(page, 'T-1002');
    expect(await violations(page)).toEqual([]);
    await context.close();
  });

  test(`axe: the name form has no violations (${theme})`, async ({ page }) => {
    await page.goto('/review');
    await expect(page.getByTestId('name-gate')).toBeVisible();
    await setTheme(page, theme);
    expect(await violations(page)).toEqual([]);
  });
}

test('axe: every Review/ story, in light and dark', async ({ page, request }) => {
  // One page load per story and theme against Storybook's dev server, which is slow on a cold CI runner.
  test.setTimeout(300_000);
  const index = (await (await request.get(`${STORYBOOK}/index.json`)).json()) as {
    entries: Record<string, { id: string; title: string; type: string }>;
  };
  const stories = Object.values(index.entries).filter(
    (e) => e.type === 'story' && e.title.startsWith('Review/'),
  );
  expect(stories.length).toBeGreaterThanOrEqual(20);
  const failures: unknown[] = [];
  for (const story of stories) {
    for (const theme of ['light', 'dark']) {
      await page.goto(
        `${STORYBOOK}/iframe.html?id=${story.id}&viewMode=story&globals=theme:${theme}`,
      );
      await page.waitForSelector('#storybook-root > *, dialog[open]', { timeout: 15_000 });
      await page.waitForTimeout(150);
      const found = await violations(page);
      if (found.length > 0) failures.push({ story: story.id, theme, found });
    }
  }
  expect(failures).toEqual([]);
});
