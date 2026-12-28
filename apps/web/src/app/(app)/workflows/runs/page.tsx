import { Suspense } from 'react';
import { Runs } from '@/features/workflows/runs';

export default function RunsPage() {
  return <Suspense><Runs /></Suspense>;
}
