import type { Metadata } from 'next';
import { LandingPage } from '@/components/LandingPage';

export const metadata: Metadata = {
  title: 'Pro Auditor | Executive AI Speech & Transcript Auditing',
  description:
    'Multilingual speech and text auditing with action-item vs. decision separation, assumption refinement, and instant executive exports.',
};

export default function HomePage() {
  return <LandingPage />;
}
