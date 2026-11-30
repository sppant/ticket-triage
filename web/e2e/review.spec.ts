import { expect, test, type Page } from '@playwright/test';
import { openDesk, select, type Reviewer } from './helpers';

// Every test here changes the one in-memory queue of the API server and builds on the tickets the
// previous ones left, so they run in order, in one worker, and are never retried.
test.describe.configure({ mode: 'serial', retries: 0 });

let ada: Reviewer;
let grace: Reviewer;

test.beforeAll(async ({ browser }) => {
  ada = await openDesk(browser, 'Ada');
  grace = await openDesk(browser, 'Grace');
});
test.afterAll(async () => {
  await ada.context.close();
  await grace.context.close().catch(() => undefined);
});

const editor = (page: Page) => page.getByTestId('draft-editor');

test('AC-Q7 presence: both reviewers see each other and which ticket the other is viewing', async () => {
  for (const { page } of [ada, grace]) {
    await expect(page.getByTestId('presence-count')).toHaveText('(2)');
    await expect(page.getByTestId('presence-entry')).toHaveCount(2);
  }
  await expect(ada.page.getByTestId('presence')).toContainText('Grace');
  await expect(grace.page.getByTestId('presence')).toContainText('Ada');

  await select(ada.page, 'T-1002');
  await expect(grace.page.getByTestId('viewers-T-1002')).toHaveText(/Ada viewing/);
  await expect(grace.page.getByTestId('presence')).toContainText(
    'Viewing: App crashes when exporting',
  );

  // Typing without saving shows as "Editing" to the other reviewer.
  await editor(ada.page).fill('Draft in progress');
  await expect(grace.page.getByTestId('presence')).toContainText(
    'Editing: App crashes when exporting',
  );
  await select(ada.page, 'T-1001'); // leave T-1002 untouched for the later tests
  await expect(grace.page.getByTestId('viewers-T-1002')).toHaveCount(0);
});

test('AC-Q7 live edit: a saved edit appears in the other window without a reload', async () => {
  await select(ada.page, 'T-1001');
  await select(grace.page, 'T-1001');
  const text = 'Live edit from Ada: we will refund the duplicate charge today.';
  await editor(ada.page).fill(text);
  await ada.page.getByTestId('save-edit').click();

  // Optimistic: Ada sees it as saved straight away; the server confirms version 2.
  await expect(ada.page.getByTestId('ticket-version')).toContainText('version 2');
  await expect(editor(grace.page)).toHaveValue(text);
  await expect(grace.page.getByTestId('ticket-version')).toContainText('version 2');
  // The audit panel of the other reviewer has the decision, with before and after.
  const event = grace.page.getByTestId('audit-event').first();
  await expect(event).toContainText('Ada');
  await expect(event).toContainText('edited');
  await event.getByText('Show change').click();
  await expect(event).toContainText(text);
});

test('AC-Q7 conflict, "Take their version": the stale save is refused and my text is dropped', async () => {
  // Both start from the same version of T-1001 (version 2 after the live edit).
  const theirs = 'Ada again: version two of the reply.';
  const mine = 'Grace wrote this against the old version.';
  await editor(grace.page).fill(mine); // Grace is now editing, based on version 2
  await expect(ada.page.getByTestId('presence')).toContainText('Editing: Charged twice');
  await editor(ada.page).fill(theirs);
  await ada.page.getByTestId('save-edit').click();
  await expect(ada.page.getByTestId('ticket-version')).toContainText('version 3');

  // Grace's text is kept and she is told, but nothing is refused until she saves.
  await expect(grace.page.getByTestId('remote-change')).toContainText('Ada saved a change');
  await expect(editor(grace.page)).toHaveValue(mine);
  await grace.page.getByTestId('save-edit').click();

  const dialog = grace.page.getByTestId('conflict-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Ada changed this ticket');
  await expect(grace.page.getByTestId('conflict-theirs')).toHaveText(theirs);
  await expect(grace.page.getByTestId('conflict-mine')).toHaveText(mine);
  // The screen went back to the server's version underneath (rolled back), at version 3.
  await expect(grace.page.getByTestId('ticket-version')).toContainText('version 3');

  await grace.page.getByTestId('conflict-take-theirs').click();
  await expect(dialog).not.toBeVisible();
  await expect(editor(grace.page)).toHaveValue(theirs);
  await expect(grace.page.getByTestId('remote-change')).toHaveCount(0);
  // Nothing of Grace's was saved: still version 3 for both.
  await expect(ada.page.getByTestId('ticket-version')).toContainText('version 3');
});

test('AC-Q7 conflict, "Keep my text": my text is saved on top of theirs for everyone', async () => {
  await select(ada.page, 'T-1002');
  await select(grace.page, 'T-1002');
  const theirs = 'Ada fixed the typo in the second sentence.';
  const mine = 'Grace prefers a shorter reply.';
  await editor(grace.page).fill(mine);
  await editor(ada.page).fill(theirs);
  await ada.page.getByTestId('save-edit').click();
  await expect(grace.page.getByTestId('remote-change')).toBeVisible();

  await grace.page.getByTestId('save-edit').click();
  await expect(grace.page.getByTestId('conflict-dialog')).toBeVisible();
  await grace.page.getByTestId('conflict-keep-mine').click();

  // Grace's text now wins, as a new version (3), and Ada sees it live.
  await expect(grace.page.getByTestId('ticket-version')).toContainText('version 3');
  await expect(editor(ada.page)).toHaveValue(mine);
  await expect(ada.page.getByTestId('ticket-version')).toContainText('version 3');
  await expect(grace.page.getByTestId('audit-event').first()).toContainText('Grace');
});

test('AC-Q7 status change: an approval shows up in the other window at once and locks the ticket', async () => {
  await select(ada.page, 'T-1003');
  await select(grace.page, 'T-1003');
  await ada.page.getByTestId('approve').click();
  await expect(ada.page.getByTestId('ticket-panel').getByTestId('status-badge')).toHaveText(
    'Approved',
  );

  await expect(grace.page.getByTestId('queue-item-T-1003').getByTestId('status-badge')).toHaveText(
    'Approved',
  );
  await expect(grace.page.getByTestId('ticket-panel').getByTestId('status-badge')).toHaveText(
    'Approved',
  );
  await expect(grace.page.getByTestId('approve')).toBeDisabled();
  await expect(grace.page.getByTestId('reject')).toBeDisabled();
  await expect(editor(grace.page)).toHaveAttribute('readonly', '');
  await expect(grace.page.getByTestId('queue-count')).toContainText('3 pending of 4');
});

test('AC-W16 the whole flow works with the keyboard only: select, edit, save, reject', async () => {
  const { page } = ada;
  const focused = (testId: string) =>
    page.evaluate((id) => document.activeElement?.getAttribute('data-testid') === id, testId);
  async function tabTo(testId: string, key = 'Tab') {
    for (let i = 0; i < 40; i++) {
      if (await focused(testId)) return;
      await page.keyboard.press(key);
    }
    throw new Error(`could not reach ${testId} with the keyboard`);
  }

  await page.getByTestId('change-name').focus(); // start from a known place near the top
  await tabTo('queue-item-T-1004');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ticket-panel')).toContainText('T-1004');

  await tabTo('draft-editor');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Typed with the keyboard only.');
  await tabTo('save-edit');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ticket-version')).toContainText('version 2');

  await tabTo('reject');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ticket-panel').getByTestId('status-badge')).toHaveText('Rejected');
  await expect(grace.page.getByTestId('queue-item-T-1004').getByTestId('status-badge')).toHaveText(
    'Rejected',
  );
  // Focus is visible: the focused element has an outline.
  await page.getByTestId('change-name').focus();
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
  expect(outline).not.toBe('none');
});

test('AC-W13 optimistic update, then rollback with an explanation when the server refuses', async ({
  browser,
}) => {
  // A third reviewer whose socket we control: the server never sees the edit, and the "server"
  // answers late with a refusal.
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.routeWebSocket(/\/review\/ws/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string; requestId?: string };
      if (message.type === 'edit') {
        setTimeout(
          () =>
            ws.send(
              JSON.stringify({
                type: 'ack',
                requestId: message.requestId,
                ok: false,
                code: 'not_found',
                message: 'That ticket does not exist.',
              }),
            ),
          1500,
        );
        return;
      }
      server.send(raw);
    });
    server.onMessage((raw) => ws.send(raw));
  });
  await page.goto('/review');
  await page.getByLabel('Display name').fill('Linus');
  await page.getByTestId('name-submit').click();
  await expect(page.getByTestId('queue-item-T-1002')).toBeVisible();
  await select(page, 'T-1002');
  const before = await editor(page).inputValue();

  await editor(page).fill('An edit the server will refuse');
  await page.getByTestId('save-edit').click();
  // Straight away: the queue shows it as saving and the version moved on, before any answer.
  await expect(page.getByTestId('queue-item-T-1002')).toContainText('Saving');
  await expect(page.getByTestId('ticket-version')).toContainText('version 4');

  // Then the refusal arrives: back to the old version, with a reason, and the text is still mine.
  await expect(page.getByTestId('notices')).toContainText('That ticket does not exist');
  await expect(page.getByTestId('notices')).toContainText('undone');
  await expect(page.getByTestId('ticket-version')).toContainText('version 3');
  await expect(page.getByTestId('queue-item-T-1002')).not.toContainText('Saving');
  await expect(editor(page)).toHaveValue('An edit the server will refuse');
  expect(before).not.toBe('An edit the server will refuse');
  await context.close();
});

test('AC-W17 reconnecting: a dropped socket shows "Reconnecting" and comes back with fresh state', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  let sockets = 0;
  let closeFirst: (() => void) | undefined;
  await page.routeWebSocket(/\/review\/ws/, (ws) => {
    sockets += 1;
    const server = ws.connectToServer();
    if (sockets === 1) closeFirst = () => ws.close();
    ws.onMessage((raw) => server.send(raw));
    server.onMessage((raw) => ws.send(raw));
  });
  await page.goto('/review');
  await page.getByLabel('Display name').fill('Margaret');
  await page.getByTestId('name-submit').click();
  await expect(page.getByTestId('queue-item-T-1001')).toBeVisible();

  closeFirst?.();
  await expect(page.getByTestId('connection-banner')).toContainText('Reconnecting');
  await expect(page.getByTestId('save-edit')).toBeDisabled();
  await expect(page.getByTestId('connection-banner')).toHaveCount(0, { timeout: 10_000 });
  expect(sockets).toBe(2);
  // Fresh state after the reconnect includes everything done meanwhile.
  await expect(page.getByTestId('queue-item-T-1003').getByTestId('status-badge')).toHaveText(
    'Approved',
  );
  await context.close();
});
