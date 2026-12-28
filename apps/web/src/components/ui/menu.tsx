'use client';
import { DropdownMenu } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const menuBox = 'z-50 max-h-[70vh] min-w-56 max-w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border bg-panel p-1.5 shadow-2xl shadow-black/30 [animation:rise_.15s_ease-out]';

export const MenuItem = ({ className, ...props }: ComponentProps<typeof DropdownMenu.Item>) => (
  <DropdownMenu.Item className={cn('flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm outline-none data-[highlighted]:bg-raised [&_svg]:size-4 [&_svg]:shrink-0', className)} {...props} />
);
