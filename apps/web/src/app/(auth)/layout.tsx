import type { ReactNode } from 'react';
import { AuthPanel } from '@/features/auth/auth-panel';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthPanel>{children}</AuthPanel>;
}
