import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export interface Reviewer {
  name: string;
  context: BrowserContext;
  page: Page;
}

/** A separate browser context (its own storage and socket), signed in under `name`. */
export async function openDesk(browser: Browser, name: string): Promise<Reviewer> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/review');
  await page.getByLabel('Display name').fill(name);
  await page.getByTestId('name-submit').click();
  await expect(page.getByTestId('you')).toHaveText(name);
  await expect(page.getByTestId('queue-item-T-1001')).toBeVisible();
  await expect(page.getByTestId('connection-banner')).toHaveCount(0);
  return { name, context, page };
}

export async function select(page: Page, ticketId: string): Promise<void> {
  await page.getByTestId(`queue-item-${ticketId}`).click();
  await expect(page.getByTestId('ticket-panel')).toContainText(ticketId);
}
