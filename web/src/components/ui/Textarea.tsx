import clsx from 'clsx';
import type { ComponentProps } from 'react';
import { fieldClass } from './Input';

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={clsx(fieldClass, 'min-h-40 resize-y py-2.5 leading-6', className)}
      {...props}
    />
  );
}
