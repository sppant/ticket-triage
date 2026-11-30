import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { PRESENCE, TICKETS } from '@/lib/review/fixtures';
import { PresenceBar } from './PresenceBar';

const titles = Object.fromEntries(TICKETS.map((t) => [t.id, t.subject]));

const meta = {
  title: 'Review/PresenceBar',
  component: PresenceBar,
  args: { presence: PRESENCE, youId: 'c2', titles },
  decorators: [
    (Story) => (
      <div className="max-w-xs">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PresenceBar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Dark: Story = { globals: { theme: 'dark' } };
export const OnlyYou: Story = { args: { presence: PRESENCE.slice(1, 2) } };
