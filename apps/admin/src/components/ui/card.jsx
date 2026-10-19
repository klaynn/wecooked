import React from 'react';
import { cn } from '../../lib/utils.js';

export const Card = React.forwardRef(function Card({ className, ...props }, ref) {
  return <div ref={ref} data-slot="card" className={cn('wc-ui-card rounded-lg border bg-card text-card-foreground', className)} {...props} />;
});

export function CardHeader({ className, ...props }) {
  return <div data-slot="card-header" className={cn('flex flex-col gap-1.5 p-4', className)} {...props} />;
}

export function CardTitle({ className, ...props }) {
  return <h2 data-slot="card-title" className={cn('text-sm font-semibold leading-none', className)} {...props} />;
}

export function CardContent({ className, ...props }) {
  return <div data-slot="card-content" className={cn('p-4 pt-0', className)} {...props} />;
}
