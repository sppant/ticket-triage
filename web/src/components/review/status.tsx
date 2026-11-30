import { CircleCheck, CircleX, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ReviewStatus } from '@/lib/review/protocol';
import { Badge, type BadgeTone } from '../ui/Badge';

export const STATUS_META: Record<
  ReviewStatus,
  { label: string; tone: BadgeTone; icon: ReactNode }
> = {
  pending: { label: 'Pending', tone: 'amber', icon: <Clock size={13} /> },
  approved: { label: 'Approved', tone: 'green', icon: <CircleCheck size={13} /> },
  rejected: { label: 'Rejected', tone: 'red', icon: <CircleX size={13} /> },
};

/** Status as icon plus text, never colour alone (AC-W11). */
export function StatusBadge({ status }: { status: ReviewStatus }) {
  const meta = STATUS_META[status];
  return (
    <Badge tone={meta.tone} icon={meta.icon} data-testid="status-badge">
      {meta.label}
    </Badge>
  );
}
