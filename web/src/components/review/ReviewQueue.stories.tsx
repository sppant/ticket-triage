import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { fn } from 'storybook/test';
import { PRESENCE, TICKETS } from '@/lib/review/fixtures';
import { ReviewQueue } from './ReviewQueue';

const display = TICKETS.map((t) => ({ ...t, pending: false }));

const meta = {
  title: 'Review/ReviewQueue',
  component: ReviewQueue,
  args: {
    tickets: display,
    selectedId: 'T-1001',
    presence: PRESENCE,
    youId: 'c4',
    onSelect: fn(),
  },
  decorators: [
    (Story) => (
      <div className="max-w-xs">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ReviewQueue>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Dark: Story = { globals: { theme: 'dark' } };
export const Saving: Story = {
  args: {
    tickets: display.map((t, i) => (i === 1 ? { ...t, pending: true, status: 'approved' } : t)),
  },
};
export const Empty: Story = { args: { tickets: [] } };
