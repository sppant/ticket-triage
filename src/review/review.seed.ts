import type { ReviewTicket } from './review.types';

const SEEDED_AT = '2026-01-01T00:00:00.000Z';

/** The four example tickets of the web UI, already triaged (synthetic data), all pending. */
export const SEED_TICKETS: readonly ReviewTicket[] = [
  {
    id: 'T-1001',
    subject: 'Charged twice for my March subscription',
    body: 'Hi, I noticed two identical charges of $49.00 on my card for the March subscription. Could you refund the duplicate payment? Thanks!',
    category: 'billing',
    priority: 'high',
    draft:
      'Thanks for flagging this, and sorry about the double charge. We are checking your March invoice and will refund the duplicate $49.00 payment. You should see it on your card within 5 to 10 business days.',
    status: 'pending',
    version: 1,
    updatedAt: SEEDED_AT,
  },
  {
    id: 'T-1002',
    subject: 'App crashes when exporting a report to PDF',
    body: 'Every time I click "Export to PDF" on the monthly report, the page freezes and then shows a blank screen. It started after yesterday\'s update. Chrome 126 on Windows 11.',
    category: 'bug',
    priority: 'medium',
    draft:
      'Thanks for the detailed report. We can see the PDF export problem on Chrome 126 and have passed it to the engineering team. In the meantime you can export the report as CSV, which is not affected.',
    status: 'pending',
    version: 1,
    updatedAt: SEEDED_AT,
  },
  {
    id: 'T-1003',
    subject: 'Cannot sign in, please call me',
    body: 'Hello, I am locked out of my account. My name is Maria Gonzalez, my email is maria.gonzalez@example.com and my phone number is +1 415 555 0132. Please call me back as soon as you can, it is urgent.',
    category: 'account',
    priority: 'high',
    draft:
      'Sorry you are locked out. We have sent a reset link to the email address on your account. If it does not arrive within a few minutes, reply here and we will verify your identity and unlock the account.',
    status: 'pending',
    version: 1,
    updatedAt: SEEDED_AT,
  },
  {
    id: 'T-1004',
    subject: 'Would love a dark mode',
    body: 'I use the dashboard late at night and the bright theme is hard on the eyes. Is a dark mode on the roadmap? It would make the product a lot nicer to use.',
    category: 'feature_request',
    priority: 'low',
    draft:
      'Thanks for the suggestion. A dark theme is a popular request and we have added your vote to it. We do not have a date to share yet, but we will let you know when it ships.',
    status: 'pending',
    version: 1,
    updatedAt: SEEDED_AT,
  },
];
