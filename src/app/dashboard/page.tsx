import type { Metadata } from 'next';
import { AuditWorkspace } from '@/components/AuditWorkspace';

export const metadata: Metadata = {
  title: 'Audit Workspace | Pro Auditor',
  description:
    'Analyze transcripts and voice recordings with structured JSON extraction, decision separation, assumption refinement, and executive exports.',
};

export default function DashboardPage() {
  return <AuditWorkspace />;
}
