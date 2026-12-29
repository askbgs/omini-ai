import type { Metadata } from 'next';
import { LEGAL } from '@/features/legal/content';
import { LegalPage } from '@/features/legal/page';

export const metadata: Metadata = { title: LEGAL.refunds.title, robots: { index: true } };
export default function Page() { return <LegalPage doc="refunds" />; }
