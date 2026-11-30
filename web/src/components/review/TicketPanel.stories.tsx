import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { fn } from 'storybook/test';
import { TICKETS } from '@/lib/review/fixtures';
import { TicketPanel } from './TicketPanel';

const [pending, , approved] = TICKETS.map((t) => ({ ...t, pending: false }));

const meta = {
  title: 'Review/TicketPanel',
  component: TicketPanel,
  args: {
    ticket: pending!,
    connected: true,
    onSave: fn(),
    onApprove: fn(),
    onReject: fn(),
    onEditingChange: fn(),
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TicketPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Pending: Story = {};
export const PendingDark: Story = { globals: { theme: 'dark' } };
export const Approved: Story = { args: { ticket: approved! } };
export const SavingEdit: Story = { args: { ticket: { ...pending!, pending: true } } };
export const Offline: Story = { args: { connected: false } };
