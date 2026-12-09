import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Building2, LayoutDashboard } from 'lucide-react';
import AppShell from '../../components/layout/AppShell';
import { listDuplicateOrganizations } from '../../services/org.service';
import PlatformOverview from './PlatformOverview';
import Organisations from './Organisations';

// SUPER_ADMIN console: an overview of platform usage, and the list of
// organisations to approve, manage and merge.
export default function PlatformDashboard({ onInstall }) {
  const [duplicates, setDuplicates] = useState([]);
  const loadDuplicates = useCallback(() => {
    listDuplicateOrganizations().then((d) => setDuplicates(d.groups)).catch(() => setDuplicates([]));
  }, []);
  useEffect(loadDuplicates, [loadDuplicates]);

  const extra = duplicates.reduce((n, g) => n + g.organizations.length - 1, 0);
  const nav = [
    { to: '/platform', label: 'Overview', icon: LayoutDashboard, end: true },
    {
      to: '/platform/organisations', label: 'Organisations', short: 'Orgs', icon: Building2,
      ...(extra > 0 ? { badge: extra, badgeLabel: `${extra} possible duplicate${extra === 1 ? '' : 's'}` } : {}),
    },
  ];

  return (
    <AppShell nav={nav} onInstall={onInstall}>
      <Routes>
        <Route index element={<PlatformOverview duplicateCount={extra} />} />
        <Route path="organisations" element={<Organisations duplicates={duplicates} onMerged={loadDuplicates} />} />
        <Route path="*" element={<Navigate to="/platform" replace />} />
      </Routes>
    </AppShell>
  );
}
