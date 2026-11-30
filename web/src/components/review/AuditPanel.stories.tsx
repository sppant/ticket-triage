import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { AUDIT } from '@/lib/review/fixtures';
import { AuditPanel } from './AuditPanel';

const meta = {
  title: 'Review/AuditPanel',
  component: AuditPanel,
  args: { events: AUDIT },
  decorators: [
    (Story) => (
      <div className="max-w-xs">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AuditPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Dark: Story = { globals: { theme: 'dark' } };
export const Empty: Story = { args: { events: [] } };
