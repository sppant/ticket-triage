import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { fn } from 'storybook/test';
import type { StreamMeta } from '@/lib/stream';
import { StreamedReplyView } from './StreamedReply';

const meta_: StreamMeta = {
  provider: 'ollama',
  model: 'qwen2.5:1.5b',
  route_reason: 'local model: ticket contains personal data',
  sources: ['Duplicate charges and failed payments'],
  retrieval: 'embedding',
};
const TEXT =
  'Thanks for reaching out. We have logged your billing request and will follow up soon.';

const meta = {
  title: 'Review/StreamedReply',
  component: StreamedReplyView,
  args: { view: { status: 'idle' }, onStart: fn(), onStop: fn(), onUse: fn() },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof StreamedReplyView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Idle: Story = {};
export const Streaming: Story = {
  args: {
    view: { status: 'streaming', text: 'Thanks for reaching out. We have logged', meta: meta_ },
  },
};
export const Done: Story = {
  args: { view: { status: 'done', text: TEXT, meta: meta_, firstTokenMs: 410, latencyMs: 2300 } },
};
export const DoneDark: Story = { ...Done, globals: { theme: 'dark' } };
export const Stopped: Story = {
  args: { view: { status: 'stopped', text: 'Thanks for reaching out.', meta: meta_ } },
};
export const Failed: Story = {
  args: { view: { status: 'error', text: '', message: 'The model provider failed' } },
};
export const ConnectionLost: Story = {
  args: { view: { status: 'dropped', text: 'Thanks for reaching out. We have', meta: meta_ } },
};
