import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { fn } from 'storybook/test';
import { ticket } from '@/lib/review/fixtures';
import { ConflictDialog } from './ConflictDialog';

const theirs = ticket({
  version: 2,
  draft:
    'Thanks for flagging this, and sorry about the double charge. We will refund the duplicate within 5 days.',
});

const meta = {
  title: 'Review/ConflictDialog',
  component: ConflictDialog,
  args: {
    conflict: {
      ticketId: 'T-1001',
      action: 'edit',
      mine: 'Thanks for flagging this. We are looking into the charge and will reply by tomorrow.',
      theirs,
      by: 'Ada',
    },
    onTakeTheirs: fn(),
    onKeepMine: fn(),
  },
} satisfies Meta<typeof ConflictDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const EditConflict: Story = {};
export const EditConflictDark: Story = { globals: { theme: 'dark' } };
export const DecisionConflict: Story = {
  args: { conflict: { ticketId: 'T-1001', action: 'approve', theirs, by: 'Ada' } },
};
