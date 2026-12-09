import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  Activity, ArrowDownRight, ArrowUpRight, Building2, Bus, CircleAlert, Clock, Minus, Radar, Route, TrendingUp, Users, Wallet,
} from 'lucide-react';
import ErrorMessage from '../../components/common/ErrorMessage';
import ButtonSelect from '../../components/common/ButtonSelect';
import { getPlatformMetrics } from '../../services/org.service';
import { formatMoney, formatNumber, LOCALE } from '../../utils/format';
import { AXIS, Card, DataTable, GRID, TooltipBox } from '../admin/OverviewCharts';

// Platform overview for the super admin: how the whole product is used,
// across every organisation, with the change against the previous period.

const RANGES = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
];
const PROFILE_LABEL = { UNIVERSITY: 'Universities', SCHOOL: 'Schools', COMPANY: 'Companies' };
const PROFILE_COLOUR = { UNIVERSITY: 'var(--viz-1)', SCHOOL: 'var(--viz-3)', COMPANY: 'var(--viz-4)' };

const hourFmt = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', timeZone: 'UTC' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longFmt = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const compact = (n) => (n >= 1e6 ? `${formatNumber(Math.round(n / 1e5) / 10)}M` : n >= 1e3 ? `${formatNumber(Math.round(n / 100) / 10)}k` : formatNumber(n));
const kes = (n) => formatMoney(n);

// Change against the previous period, as a signed percentage.
function change(current, previous) {
  if (!previous) return current ? null : 0;
  return Math.round(((current - previous) / previous) * 100);
}

function Kpi({ icon: Icon, label, value, current, previous, rangeLabel }) {
  const pct = change(current, previous);
  const up = pct > 0;
  const flat = pct === 0;
  const Arrow = pct == null ? TrendingUp : flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  const tone = pct == null ? 'text-link' : flat ? 'text-muted-foreground' : up ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400';
  return (
    <div className="glass-card p-4 min-w-0">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon size={14} aria-hidden="true" /> {label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight tabular-nums text-foreground">{value}</p>
      {previous !== undefined && (
        <p className={`mt-0.5 flex items-center gap-1 text-xs ${tone}`}>
          <Arrow size={14} aria-hidden="true" />
          {pct == null ? 'new this period' : `${flat ? 'no change' : `${up ? '+' : ''}${pct}%`}`}
          <span className="text-muted-foreground">vs previous {rangeLabel}</span>
        </p>
      )}
    </div>
  );
}

function Snapshot({ icon: Icon, label, value, detail }) {
  return (
    <div className="glass-card p-4 min-w-0">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon size={14} aria-hidden="true" /> {label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight tabular-nums text-foreground">{value}</p>
      {detail && <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>}
    </div>
  );
}

// One time-series chart: areas or stacked bars, with a table view.
function SeriesChart({ id, icon, title, subtitle, data, series, bucket, kind = 'area', format = compact }) {
  const tick = (t) => (bucket === 'hour' ? hourFmt.format(new Date(t)) : dayFmt.format(new Date(t)));
  const total = series.map((s) => data.reduce((sum, p) => sum + p[s.key], 0));
  const Chart = kind === 'bar' ? BarChart : AreaChart;
  return (
    <Card id={id} icon={icon} title={title} subtitle={subtitle}>
      <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {series.map((s, i) => (
          <span key={s.key} className="flex items-center gap-1.5 text-muted-foreground">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.colour }} aria-hidden="true" />
            {s.label} <span className="font-semibold text-foreground tabular-nums">{format(total[i])}</span>
          </span>
        ))}
      </p>
      <div className="mt-3 h-52" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <Chart data={data} margin={{ top: 6, right: 4, bottom: 0, left: -8 }} barCategoryGap="20%">
            <CartesianGrid {...GRID} />
            <XAxis dataKey="t" tickFormatter={tick} tick={AXIS} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis tickFormatter={format} tick={AXIS} tickLine={false} axisLine={false} width={44} allowDecimals={false} />
            <Tooltip
              cursor={{ fill: 'rgb(var(--c-muted))', stroke: 'rgb(var(--c-border))' }}
              content={({ active, payload }) => {
                const p = active && payload?.[0]?.payload;
                if (!p) return null;
                return <TooltipBox title={bucket === 'hour' ? longFmt.format(new Date(p.t)) : dayFmt.format(new Date(p.t))}
                  rows={series.map((s) => [s.label, format(p[s.key]), s.colour])} />;
              }}
            />
            {series.map((s) => (kind === 'bar'
              ? <Bar key={s.key} dataKey={s.key} stackId="a" fill={s.colour} maxBarSize={28} isAnimationActive={false} />
              : <Area key={s.key} dataKey={s.key} type="monotone" stroke={s.colour} fill={s.colour} fillOpacity={0.15} strokeWidth={2} isAnimationActive={false} />))}
          </Chart>
        </ResponsiveContainer>
      </div>
      <DataTable caption={title} columns={[bucket === 'hour' ? 'Hour (UTC)' : 'Day', ...series.map((s) => s.label)]}
        rows={data.map((p) => [tick(p.t), ...series.map((s) => format(p[s.key]))])} />
    </Card>
  );
}

function ProfileDonut({ byProfile }) {
  const rows = Object.entries(byProfile).map(([profile, count]) => ({ profile, count }));
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <Card id="profile-title" icon={Building2} title="Customers by type" subtitle="Active organisations">
      {total === 0 ? <p className="mt-4 text-sm text-muted-foreground">No active organisations yet.</p> : (
        <>
          <div className="mt-2 h-52" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={rows} dataKey="count" nameKey="profile" innerRadius="58%" outerRadius="85%" paddingAngle={2} isAnimationActive={false}>
                  {rows.map((r) => <Cell key={r.profile} fill={PROFILE_COLOUR[r.profile]} />)}
                </Pie>
                <Legend formatter={(v) => <span className="text-xs text-muted-foreground">{PROFILE_LABEL[v] || v}</span>} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <DataTable caption="Customers by type" columns={['Type', 'Organisations']}
            rows={rows.map((r) => [PROFILE_LABEL[r.profile] || r.profile, formatNumber(r.count)])} />
        </>
      )}
    </Card>
  );
}

function TopOrganizations({ rows, rangeLabel }) {
  return (
    <Card id="top-title" icon={Activity} title="Most active organisations" subtitle={`Last ${rangeLabel}`} className="lg:col-span-2"
      action={<Link to="/platform/organisations?status=ACTIVE" className="text-sm font-medium text-link shrink-0">All organisations</Link>}>
      {rows.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">No activity yet.</p> : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Most active organisations</caption>
            <thead>
              <tr className="text-xs text-muted-foreground text-right">
                <th scope="col" className="py-2 pr-3 font-medium text-left">Organisation</th>
                <th scope="col" className="py-2 px-3 font-medium">Active users</th>
                <th scope="col" className="py-2 px-3 font-medium">Trips</th>
                <th scope="col" className="py-2 px-3 font-medium hidden sm:table-cell">GPS pings</th>
                <th scope="col" className="py-2 px-3 font-medium hidden md:table-cell">Revenue</th>
                <th scope="col" className="py-2 pl-3 font-medium hidden md:table-cell">Members · vehicles</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((o) => (
                <tr key={o.id} className="text-right tabular-nums">
                  <th scope="row" className="py-2 pr-3 text-left font-medium text-foreground">
                    {o.name}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {o.lastActiveAt ? `Last active ${dayFmt.format(new Date(o.lastActiveAt))}` : 'Never signed in'}
                    </span>
                  </th>
                  <td className="py-2 px-3">{formatNumber(o.activeUsers)}</td>
                  <td className="py-2 px-3">{formatNumber(o.trips)}</td>
                  <td className="py-2 px-3 hidden sm:table-cell">{compact(o.pings)}</td>
                  <td className="py-2 px-3 hidden md:table-cell">{kes(o.revenue)}</td>
                  <td className="py-2 pl-3 hidden md:table-cell text-muted-foreground">{formatNumber(o.members)} · {formatNumber(o.vehicles)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function Attention({ totals, idle, duplicates }) {
  const items = [
    totals.organizations.pending > 0 && {
      to: '/platform/organisations?status=PENDING', icon: Clock,
      text: `${formatNumber(totals.organizations.pending)} organisation${totals.organizations.pending === 1 ? '' : 's'} waiting for approval`,
    },
    duplicates > 0 && {
      to: '/platform/organisations#duplicates', icon: CircleAlert,
      text: `${formatNumber(duplicates)} possible duplicate organisation${duplicates === 1 ? '' : 's'} to merge`,
    },
    totals.accessRequestsWaiting3d > 0 && {
      icon: Users, text: `${formatNumber(totals.accessRequestsWaiting3d)} access request${totals.accessRequestsWaiting3d === 1 ? '' : 's'} waiting more than 3 days`,
    },
    idle.length > 0 && {
      to: '/platform/organisations?status=ACTIVE', icon: Activity,
      text: `${formatNumber(idle.length)} active organisation${idle.length === 1 ? '' : 's'} with no sign-ins for 14 days: ${idle.slice(0, 3).map((o) => o.name).join(', ')}${idle.length > 3 ? '…' : ''}`,
    },
  ].filter(Boolean);
  return (
    <Card id="attention-title" icon={CircleAlert} title="Needs attention">
      {items.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nothing needs you right now.</p> : (
        <ul className="mt-3 divide-y divide-border">
          {items.map((item) => {
            const body = <span className="flex items-start gap-2.5 py-2.5 text-sm"><item.icon size={16} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />{item.text}</span>;
            return <li key={item.text}>{item.to ? <Link to={item.to} className="block hover:text-link">{body}</Link> : body}</li>;
          })}
        </ul>
      )}
    </Card>
  );
}

export default function PlatformOverview({ duplicateCount = 0 }) {
  const [params, setParams] = useSearchParams();
  const range = RANGES.some((r) => r.value === params.get('range')) ? params.get('range') : '7d';
  const rangeLabel = RANGES.find((r) => r.value === range).label;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    setLoading(true);
    getPlatformMetrics(range).then(setData).catch(() => setError('Could not load platform metrics.')).finally(() => setLoading(false));
  };
  useEffect(load, [range]);

  const { current: c, previous: p } = data?.kpis || {};

  return (
    <div className="page">
      <div className="page-header flex-wrap gap-3">
        <div>
          <h1 className="page-title">Platform overview</h1>
          <p className="page-subtitle">Usage across every organisation{data ? `, updated ${longFmt.format(new Date(data.to))} UTC` : ''}.</p>
        </div>
        <ButtonSelect ariaLabel="Time range" size="sm" options={RANGES} value={range}
          onChange={(value) => setParams((prev) => { const n = new URLSearchParams(prev); n.set('range', value); return n; }, { replace: true })} />
      </div>

      {error && (
        <div>
          <ErrorMessage message={error} />
          <button type="button" className="btn-secondary" onClick={load}>Try again</button>
        </div>
      )}

      {!data && !error && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="glass-card p-4"><div className="skeleton h-16" /></div>)}
        </div>
      )}

      {data && (
        <div className={`flex flex-col gap-5 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <section aria-label={`Last ${rangeLabel}`} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Kpi icon={Users} label="Active users" value={formatNumber(c.activeUsers)} current={c.activeUsers} previous={p.activeUsers} rangeLabel={rangeLabel} />
            <Kpi icon={TrendingUp} label="New sign-ups" value={formatNumber(c.newUsers)} current={c.newUsers} previous={p.newUsers} rangeLabel={rangeLabel} />
            <Kpi icon={Route} label="Trips run" value={formatNumber(c.trips)} current={c.trips} previous={p.trips} rangeLabel={rangeLabel} />
            <Kpi icon={Wallet} label="Payments collected" value={kes(c.revenue)} current={c.revenue} previous={p.revenue} rangeLabel={rangeLabel} />
            <Kpi icon={Radar} label="GPS pings" value={compact(c.pings)} current={c.pings} previous={p.pings} rangeLabel={rangeLabel} />
            <Kpi icon={Building2} label="New organisations" value={formatNumber(c.newOrganizations)} current={c.newOrganizations} previous={p.newOrganizations} rangeLabel={rangeLabel} />
            <Snapshot icon={Building2} label="Organisations" value={formatNumber(data.totals.organizations.active)}
              detail={`active · ${formatNumber(data.totals.organizations.pending)} pending · ${formatNumber(data.totals.organizations.suspended)} suspended`} />
            <Snapshot icon={Bus} label="Users · vehicles" value={`${compact(data.totals.totalUsers)} · ${compact(data.totals.vehicles)}`} detail="all time" />
          </section>

          <div className="grid lg:grid-cols-2 gap-5 min-w-0">
            <SeriesChart id="active-title" icon={Users} title="Active users" subtitle={`People who used Transtrack, per ${data.bucket}`}
              data={data.series.activeUsers} bucket={data.bucket} series={[{ key: 'users', label: 'Active users', colour: 'var(--viz-1)' }]} />
            <SeriesChart id="growth-title" icon={TrendingUp} title="Growth" subtitle={`New sign-ups and organisations, per ${data.bucket}`} kind="bar"
              data={data.series.growth} bucket={data.bucket} series={[
                { key: 'users', label: 'Sign-ups', colour: 'var(--viz-1)' },
                { key: 'organizations', label: 'Organisations', colour: 'var(--viz-2)' },
              ]} />
            <SeriesChart id="trips-title" icon={Route} title="Trips" subtitle={`Runs by status, per ${data.bucket}`} kind="bar"
              data={data.series.trips} bucket={data.bucket} series={[
                { key: 'completed', label: 'Completed', colour: 'var(--viz-3)' },
                { key: 'cancelled', label: 'Cancelled', colour: 'var(--viz-5)' },
              ]} />
            <SeriesChart id="pings-title" icon={Radar} title="GPS traffic" subtitle={`Location updates received, per ${data.bucket}`}
              data={data.series.pings} bucket={data.bucket} series={[{ key: 'pings', label: 'Pings', colour: 'var(--viz-4)' }]} />
            <SeriesChart id="revenue-title" icon={Wallet} title="Payments" subtitle={`Paid passenger fees (KES), per ${data.bucket}`} kind="bar" format={compact}
              data={data.series.revenue} bucket={data.bucket} series={[{ key: 'amount', label: 'KES collected', colour: 'var(--viz-1)' }]} />
            <ProfileDonut byProfile={data.totals.byProfile} />
            <TopOrganizations rows={data.topOrganizations} rangeLabel={rangeLabel} />
            <Attention totals={data.totals} idle={data.idleOrganizations} duplicates={duplicateCount} />
          </div>
        </div>
      )}
    </div>
  );
}
