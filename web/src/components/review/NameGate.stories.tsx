import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { fn } from 'storybook/test';
import { NameGate } from './NameGate';

const meta = {
  title: 'Review/NameGate',
  component: NameGate,
  args: { onSubmit: fn() },
} satisfies Meta<typeof NameGate>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Dark: Story = { globals: { theme: 'dark' } };
