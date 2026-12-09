import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ErrorMessage from '../../../components/common/ErrorMessage';
import { getOperationsAnalytics } from '../../../services/fleet.service';
import { FuelCost } from '../OverviewCharts';

// Fuel Hub landing tab: spend, cost per km and fuel economy, using the
// same analytics as the staff overview.
export default function FuelOverview() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    getOperationsAnalytics().then((d) => setData(d.fuel)).catch(() => setError('Could not load fuel analytics.'));
  };
  useEffect(load, []);

  if (error) {
    return (
      <div>
        <ErrorMessage message={error} />
        <button type="button" className="btn-secondary" onClick={load}>Try again</button>
      </div>
    );
  }
  if (!data) return <div className="glass-card p-5" aria-hidden="true"><div className="skeleton h-80" /></div>;

  return (
    <div className="flex flex-col gap-4">
      <FuelCost data={data} currentMonth={data.monthly.at(-1)?.month} hideHubLink />
      <p className="text-sm text-muted-foreground">
        Figures come from recorded fill-ups. <Link to="/admin/fuel/records" className="text-link font-medium">Record a fill-up</Link> to keep them current.
      </p>
    </div>
  );
}
