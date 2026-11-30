import { expect, test, type Page } from '@playwright/test';
import { openDesk } from './helpers';

// These tests only read the queue, so they can run beside the others.

async function startStream(page: Page) {
  await page.getByTestId('stream-start').click();
}

test('AC-Q7 the streamed reply renders progressively and ends with a complete, usable draft', async ({
  browser,
}) => {
  const { page, context } = await openDesk(browser, 'Streamer');
  await startStream(page);

  // Sample the text while it streams: it must grow through several different intermediate values.
  const seen = new Set<string>();
  const status = page.getByTestId('stream-status');
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const text =
      (await page
        .getByTestId('stream-text')
        .textContent()
        .catch(() => '')) ?? '';
    if (text.trim()) seen.add(text.replace('▍', '').trim());
    if ((await status.textContent())?.startsWith('New draft ready')) break;
    await page.waitForTimeout(40);
  }
  const lengths = [...seen].map((t) => t.length).sort((a, b) => a - b);
  expect(seen.size).toBeGreaterThan(3); // more than one intermediate text was observed
  expect(lengths[0]).toBeLessThan(lengths.at(-1)! / 2); // and the first sample was a short beginning
  await expect(status).toContainText('New draft ready');
  await expect(page.getByTestId('stream-stop')).toHaveCount(0);

  const finalText = (await page.getByTestId('stream-text').textContent())!.trim();
  expect(finalText).toContain('Thanks for reaching out.');
  await expect(page.getByTestId('stream-meta')).toContainText('fake-1 via fake');
  await expect(page.getByTestId('stream-meta')).toContainText('first word after');

  // "Use this draft" moves it into the editor, ready to save.
  await page.getByTestId('stream-use').click();
  await expect(page.getByTestId('draft-editor')).toHaveValue(finalText);
  await expect(page.getByTestId('save-edit')).toBeEnabled();
  await context.close();
});

test('the Stop button ends the stream and keeps what was received', async ({ browser }) => {
  const { page, context } = await openDesk(browser, 'Stopper');
  await startStream(page);
  await expect
    .poll(async () => (await page.getByTestId('stream-text').textContent())?.length ?? 0)
    .toBeGreaterThan(8);
  await page.getByTestId('stream-stop').click();

  await expect(page.getByTestId('stream-stopped')).toBeVisible();
  const kept = await page.getByTestId('stream-text').textContent();
  expect(kept!.length).toBeGreaterThan(8);
  await page.waitForTimeout(600);
  expect(await page.getByTestId('stream-text').textContent()).toBe(kept); // nothing more arrives
  await expect(page.getByTestId('stream-status')).toHaveText('Draft stopped.');
  await expect(page.getByTestId('stream-start')).toHaveText('Write again');
  await context.close();
});

test('an error from the stream is shown with what was received so far', async ({ browser }) => {
  const { page, context } = await openDesk(browser, 'Errored');
  await page.route('**/triage/stream', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body:
        'event: token\ndata: {"text":"Thanks for "}\n\n' +
        'event: error\ndata: {"message":"The model provider failed"}\n\n',
    }),
  );
  await startStream(page);
  await expect(page.getByTestId('stream-error')).toContainText('The model provider failed');
  await expect(page.getByTestId('stream-text')).toContainText('Thanks for');
  await expect(page.getByTestId('stream-use')).toHaveCount(0);
  await context.close();
});

test('a connection that ends without done is reported as lost, keeping the text', async ({
  browser,
}) => {
  const { page, context } = await openDesk(browser, 'Dropped');
  await page.route('**/triage/stream', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: token\ndata: {"text":"Thanks for reaching "}\n\n',
    }),
  );
  await startStream(page);
  await expect(page.getByTestId('stream-error')).toContainText('connection was lost');
  await expect(page.getByTestId('stream-text')).toContainText('Thanks for reaching');
  await expect(page.getByTestId('stream-status')).toHaveText(
    'Connection lost while writing the draft.',
  );
  await context.close();
});

test('an HTTP error from the API is shown as a failed draft', async ({ browser }) => {
  const { page, context } = await openDesk(browser, 'Refused');
  await page.route('**/triage/stream', (route) => route.fulfill({ status: 400, body: '{}' }));
  await startStream(page);
  await expect(page.getByTestId('stream-error')).toContainText('status 400');
  await context.close();
});
