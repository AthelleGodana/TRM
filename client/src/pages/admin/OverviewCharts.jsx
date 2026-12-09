import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, CircleAlert, CircleCheck, Clock, Fuel, ShieldCheck, Wrench } from 'lucide-react';
import ErrorMessage from '../../components/common/ErrorMessage';
import { getOperationsAnalytics } from '../../services/fleet.service';
import { formatMoney, formatNumber, LOCALE } from '../../utils/format';

// Staff dashboard charts: on-time performance, fuel and cost, maintenance
// and compliance. Loaded lazily so the charting library stays out of the
// overview's first download. Colours come from the validated --viz-* slots
// (see index.css); every chart also has a table view.

const OTP_TARGET = 90;
const SERVICE_TYPES = [
  ['SERVICE', 'Servicing', 'var(--viz-1)'],
  ['REPAIR', 'Repairs', 'var(--viz-2)'],
  ['TYRES', 'Tyres', 'var(--viz-3)'],
  ['INSPECTION', 'Inspections', 'var(--viz-4)'],
  ['OTHER', 'Other', 'var(--viz-5)'],
];
const SEVERITY = {
  CRITICAL: { label: 'Critical', badge: 'badge-danger' },
  HIGH: { label: 'High', badge: 'badge-danger' },
  MEDIUM: { label: 'Medium', badge: 'badge-warning' },
  LOW: { label: 'Low', badge: 'badge-neutral' },
};

export const AXIS = { fontSize: 12, fill: 'rgb(var(--c-muted-fg))' };
export const GRID = { stroke: 'rgb(var(--c-border))', strokeDasharray: '0', vertical: false };
const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: 'short', timeZone: 'UTC' });
const monthLongFmt = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', timeZone: 'UTC' });

const monthLabel = (key, partial) => `${monthFmt.format(new Date(`${key}-01T00:00:00Z`))}${partial ? '*' : ''}`;
const weekLabel = (key) => dayFmt.format(new Date(`${key}T00:00:00Z`));
const pctText = (n) => (n == null ? '–' : `${formatNumber(n)}%`);
const kes = (n) => formatMoney(n);
const compactKes = (n) => (n >= 1e6 ? `${formatNumber(Math.round(n / 1e5) / 10)}M` : n >= 1e3 ? `${formatNumber(Math.round(n / 1e3))}k` : formatNumber(n));

// ── Shared pieces ──────────────────────────────────────────────────────────

export function Card({ id, icon: Icon, title, subtitle, action, className = '', children }) {
  return (
    <section className={`glass-card p-5 flex flex-col min-w-0 ${className}`} aria-labelledby={id}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id={id} className="section-title flex items-center gap-2"><Icon size={18} aria-hidden="true" />{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, detail }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg sm:text-xl font-bold tracking-tight tabular-nums text-foreground break-words">{value}</p>
      {detail && <div className="text-xs text-muted-foreground">{detail}</div>}
    </div>
  );
}

export function TooltipBox({ title, rows }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-md">
      <p className="font-semibold text-foreground">{title}</p>
      <dl className="mt-1 grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
        {rows.map(([k, v, swatch]) => (
          <div key={k} className="contents">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              {swatch && <span className="w-2 h-2 rounded-sm" style={{ background: swatch }} aria-hidden="true" />}{k}
            </dt>
            <dd className="text-right tabular-nums text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// The chart's numbers as a table, shown on request (the SVG itself is
// hidden from assistive technology). Rendered only while open, so a wide
// table never widens the page on a phone; it scrolls inside the card.
export function DataTable({ caption, columns, rows }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-3 text-xs min-w-0 max-w-full" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-link font-medium w-fit">View as table</summary>
      {open && (
      <div className="mt-2 max-w-full overflow-x-auto">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="text-muted-foreground">
              {columns.map((c, i) => <th key={c} scope="col" className={`py-1 pr-3 font-medium ${i ? 'text-right' : ''}`}>{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r[0]}>
                {r.map((cell, i) => (i === 0
                  ? <th key={i} scope="row" className="py-1 pr-3 font-normal text-foreground">{cell}</th>
                  : <td key={i} className="py-1 pr-3 text-right tabular-nums text-foreground">{cell}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </details>
  );
}

function Empty({ children }) {
  return <p className="mt-4 rounded-lg bg-muted px-4 py-6 text-sm text-muted-foreground text-center">{children}</p>;
}

// ── On-time performance ────────────────────────────────────────────────────

function Change({ now, before }) {
  if (now == null || before == null) return null;
  const diff = Math.round((now - before) * 10) / 10;
  if (diff === 0) return <span>no change vs previous 30 days</span>;
  const Up = diff > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 font-medium ${diff > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-danger'}`}>
      <Up size={14} aria-hidden="true" />{diff > 0 ? '+' : ''}{formatNumber(diff)} pts
      <span className="font-normal text-muted-foreground">&nbsp;vs previous 30 days</span>
    </span>
  );
}

function Punctuality({ data }) {
  const { trend, last30, previous30, byRoute, graceMinutes } = data;
  const hasRuns = trend.some((w) => w.runs > 0);
  const values = trend.map((w) => w.otpPct).filter((v) => v != null);
  const floor = values.length ? Math.max(0, Math.floor((Math.min(...values, OTP_TARGET) - 5) / 10) * 10) : 0;
  const step = 100 - floor > 40 ? 20 : 10;
  const yTicks = Array.from({ length: Math.floor((100 - floor) / step) + 1 }, (_, i) => 100 - i * step).reverse();

  return (
    <Card id="otp-title" icon={Clock} title="On-time performance" className="lg:col-span-2"
      subtitle={`Runs arriving no more than ${graceMinutes} minutes late · weekly, last 12 weeks`}>
      {!hasRuns ? (
        <Empty>No completed runs recorded yet. On-time performance appears once runs are logged.</Empty>
      ) : (
        <div className="mt-4 grid lg:grid-cols-[1fr_17rem] gap-6">
          <div className="min-w-0">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <Stat label="On time, last 30 days" value={pctText(last30.otpPct)} detail={<Change now={last30.otpPct} before={previous30.otpPct} />} />
              <Stat label="Average delay" value={last30.avgDelayMin == null ? '–' : `${formatNumber(last30.avgDelayMin)} min`} detail="per run, early counts as 0" />
              <Stat label="Runs" value={formatNumber(last30.runs)} detail={`${formatNumber(last30.cancelled)} cancelled`} />
            </div>
            <div className="mt-4 h-56" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trend} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid {...GRID} />
                  <XAxis dataKey="week" tickFormatter={weekLabel} tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis domain={[floor, 100]} ticks={yTicks} tickFormatter={(v) => `${v}%`} tick={AXIS} tickLine={false} axisLine={false} width={44} />
                  <ReferenceLine y={OTP_TARGET} stroke="var(--viz-target)" strokeDasharray="4 4"
                    label={{ value: `Target ${OTP_TARGET}%`, position: 'insideTopLeft', fontSize: 11, fill: 'rgb(var(--c-muted-fg))' }} />
                  <Tooltip
                    cursor={{ stroke: 'rgb(var(--c-input))', strokeWidth: 1 }}
                    content={({ active, payload }) => {
                      const w = active && payload?.[0]?.payload;
                      if (!w) return null;
                      return (
                        <TooltipBox title={`Week of ${weekLabel(w.week)}`} rows={w.runs ? [
                          ['On time', pctText(w.otpPct), 'var(--viz-1)'],
                          ['Runs', formatNumber(w.runs)],
                          ['Average delay', `${formatNumber(w.avgDelayMin)} min`],
                          ...(w.cancelled ? [['Cancelled', formatNumber(w.cancelled)]] : []),
                        ] : [['Runs', 'none recorded']]} />
                      );
                    }}
                  />
                  <Line type="monotone" dataKey="otpPct" stroke="var(--viz-1)" strokeWidth={2} dot={false}
                    activeDot={{ r: 5, strokeWidth: 2, stroke: 'rgb(var(--c-card))' }} connectNulls={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <DataTable caption="On-time performance by week" columns={['Week of', 'On time', 'Runs', 'Avg delay (min)']}
              rows={trend.map((w) => [weekLabel(w.week), pctText(w.otpPct), formatNumber(w.runs), w.avgDelayMin == null ? '–' : formatNumber(w.avgDelayMin)])} />
          </div>

          <div>
            <h4 className="text-sm font-semibold text-foreground">By route, last 30 days</h4>
            <p className="text-xs text-muted-foreground">Least punctual first</p>
            <ul className="mt-3 flex flex-col gap-3">
              {byRoute.map((r) => {
                const below = r.otpPct < OTP_TARGET;
                return (
                  <li key={r.routeId}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-foreground truncate">{r.routeName}</span>
                      <span className="tabular-nums text-foreground shrink-0">{pctText(r.otpPct)}</span>
                    </div>
                    <div className="mt-1.5 h-2 rounded-full bg-muted overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={100}
                      aria-valuenow={r.otpPct} aria-label={`${r.routeName} on-time performance`}>
                      <div className="h-full rounded-full" style={{ width: `${r.otpPct}%`, background: 'var(--viz-1)' }} />
                    </div>
                    <p className={`mt-1 text-xs flex items-center gap-1 ${below ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                      {below ? <CircleAlert size={12} aria-hidden="true" /> : <CircleCheck size={12} aria-hidden="true" />}
                      {below ? 'Below target' : 'On target'} · {formatNumber(r.runs)} runs · {formatNumber(r.avgDelayMin)} min avg delay
                    </p>
                  </li>
                );
              })}
            </ul>
            <Link to="/admin/routes" className="mt-4 inline-block text-sm font-medium text-link">Review routes and run times</Link>
          </div>
        </div>
      )}
    </Card>
  );
}

// ── Fuel and cost ──────────────────────────────────────────────────────────

export function FuelCost({ data, currentMonth, hideHubLink = false }) {
  const { monthly, last30, byVehicle } = data;
  const hasFuel = monthly.some((m) => m.litres > 0);
  const rows = monthly.map((m) => ({ ...m, partial: m.month === currentMonth }));

  return (
    <Card id="fuel-title" icon={Fuel} title="Fuel and cost" subtitle="Fuel spend by month, last 6 months"
      action={hideHubLink ? null : <Link to="/admin/fuel" className="text-sm font-medium text-link shrink-0">Fuel Hub</Link>}>
      {!hasFuel ? (
        <Empty>No fuel records in the last six months. Record fill-ups in the Fuel Hub to see spend and cost per km.</Empty>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-4">
            <Stat label="Spend, last 30 days" value={kes(last30.cost)} detail={`${formatNumber(last30.litres)} litres`} />
            <Stat label="Cost per km" value={last30.costPerKm == null ? '–' : kes(last30.costPerKm)} detail={`${formatNumber(last30.km)} km driven`} />
            <Stat label="Fuel economy" value={last30.kmPerLitre == null ? '–' : `${formatNumber(last30.kmPerLitre)} km/L`} detail="fleet average" />
          </div>
          <div className="mt-4 h-48" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: -8 }} barCategoryGap="28%">
                <CartesianGrid {...GRID} />
                <XAxis dataKey="month" tickFormatter={(k) => monthLabel(k, k === currentMonth)} tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis tickFormatter={compactKes} tick={AXIS} tickLine={false} axisLine={false} width={48} />
                <Tooltip
                  cursor={{ fill: 'rgb(var(--c-muted))' }}
                  content={({ active, payload }) => {
                    const m = active && payload?.[0]?.payload;
                    if (!m) return null;
                    return (
                      <TooltipBox title={`${monthLongFmt.format(new Date(`${m.month}-01T00:00:00Z`))}${m.partial ? ' (to date)' : ''}`} rows={[
                        ['Fuel spend', kes(m.cost), 'var(--viz-1)'],
                        ['Litres', formatNumber(m.litres)],
                        ['Distance', `${formatNumber(m.km)} km`],
                        ['Cost per km', m.costPerKm == null ? '–' : kes(m.costPerKm)],
                      ]} />
                    );
                  }}
                />
                <Bar dataKey="cost" fill="var(--viz-1)" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">* {monthLabel(currentMonth)} so far</p>
          <DataTable caption="Fuel spend by month" columns={['Month', 'Spend (KES)', 'Litres', 'Km', 'KES per km']}
            rows={rows.map((m) => [monthLabel(m.month, m.partial), formatNumber(m.cost), formatNumber(m.litres), formatNumber(m.km), m.costPerKm == null ? '–' : formatNumber(m.costPerKm)])} />

          {byVehicle.length > 0 && (
            <div className="mt-4">
              <h4 className="text-sm font-semibold text-foreground">Highest spend, last 90 days</h4>
              <ul className="mt-2 divide-y divide-border">
                {byVehicle.slice(0, 4).map((v) => (
                  <li key={v.busId} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <Link to={`/admin/buses/${v.busId}`} className="font-medium text-foreground hover:text-link tabular-nums">{v.licensePlate}</Link>
                    <span className="text-muted-foreground tabular-nums text-right">
                      {kes(v.cost)} · {v.kmPerLitre == null ? '–' : `${formatNumber(v.kmPerLitre)} km/L`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ── Maintenance and compliance ─────────────────────────────────────────────

function ComplianceBar({ compliance }) {
  const { valid, expiring, expired, tracked, compliantPct } = compliance;
  if (!tracked) return <p className="text-sm text-muted-foreground">No documents or licences with expiry dates yet.</p>;
  const parts = [
    ['Valid', valid, '#0aac23', CircleCheck],
    ['Expiring in 30 days', expiring, '#fbb315', Clock],
    ['Expired', expired, '#dc3c3d', CircleAlert],
  ];
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <p className="text-sm font-semibold text-foreground">Documents and licences</p>
        <p className="text-sm tabular-nums text-foreground">{pctText(compliantPct)} valid</p>
      </div>
      <div className="mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {parts.filter(([, n]) => n > 0).map(([label, n, color]) => (
          <div key={label} style={{ flexGrow: n, background: color }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {parts.map(([label, n, color, Icon]) => (
          <li key={label} className="flex items-center gap-1">
            <Icon size={13} style={{ color }} aria-hidden="true" />
            <span>{label}: <span className="tabular-nums text-foreground">{formatNumber(n)}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Maintenance({ data, currentMonth }) {
  const { monthlyCost, schedules, compliance, defects } = data;
  const hasCost = monthlyCost.some((m) => m.total > 0);
  const sixMonthTotal = monthlyCost.reduce((s, m) => s + m.total, 0);

  return (
    <Card id="maint-title" icon={Wrench} title="Maintenance and compliance" subtitle="Workshop spend by type, last 6 months"
      action={<Link to="/admin/maintenance" className="text-sm font-medium text-link shrink-0">Maintenance</Link>}>
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-4">
        <Stat label="Workshop spend" value={kes(sixMonthTotal)} detail="last 6 months" />
        <Stat label="Services" value={formatNumber(schedules.overdue)}
          detail={<span className={schedules.overdue ? 'text-danger font-medium' : ''}>overdue · {formatNumber(schedules.dueSoon)} due soon</span>} />
        <Stat label="Open defects" value={formatNumber(defects.open)}
          detail={`${formatNumber(defects.bySeverity.find((d) => d.severity === 'CRITICAL')?.count || 0)} critical · ${formatNumber(defects.resolvedLast30)} fixed in 30 days`} />
      </div>

      {hasCost ? (
        <>
          <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
            {SERVICE_TYPES.map(([key, label, color]) => (
              <li key={key} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: color }} aria-hidden="true" />{label}</li>
            ))}
          </ul>
          <div className="mt-2 h-44" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyCost} margin={{ top: 8, right: 4, bottom: 0, left: -8 }} barCategoryGap="28%">
                <CartesianGrid {...GRID} />
                <XAxis dataKey="month" tickFormatter={(k) => monthLabel(k, k === currentMonth)} tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis tickFormatter={compactKes} tick={AXIS} tickLine={false} axisLine={false} width={48} />
                <Tooltip
                  cursor={{ fill: 'rgb(var(--c-muted))' }}
                  content={({ active, payload }) => {
                    const m = active && payload?.[0]?.payload;
                    if (!m) return null;
                    return (
                      <TooltipBox title={`${monthLongFmt.format(new Date(`${m.month}-01T00:00:00Z`))}${m.month === currentMonth ? ' (to date)' : ''}`}
                        rows={[...SERVICE_TYPES.filter(([k]) => m[k] > 0).map(([k, label, color]) => [label, kes(m[k]), color]), ['Total', kes(m.total)]]} />
                    );
                  }}
                />
                {SERVICE_TYPES.map(([key, , color]) => (
                  <Bar key={key} dataKey={key} stackId="cost" fill={color} stroke="rgb(var(--c-card))" strokeWidth={2}
                    maxBarSize={36} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <DataTable caption="Workshop spend by month and type" columns={['Month', ...SERVICE_TYPES.map(([, l]) => l), 'Total']}
            rows={monthlyCost.map((m) => [monthLabel(m.month, m.month === currentMonth), ...SERVICE_TYPES.map(([k]) => formatNumber(m[k])), formatNumber(m.total)])} />
        </>
      ) : (
        <Empty>No services recorded in the last six months.</Empty>
      )}

      <div className="mt-5 pt-4 border-t border-border flex flex-col gap-4">
        <ComplianceBar compliance={compliance} />
        {defects.open > 0 && (
          <div>
            <p className="text-sm font-semibold text-foreground">Open defects by severity</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {defects.bySeverity.filter((d) => d.count > 0).map((d) => (
                <li key={d.severity}>
                  <Link to="/admin/maintenance?tab=defects" className={`${SEVERITY[d.severity].badge} tabular-nums`}>
                    {SEVERITY[d.severity].label}: {d.count}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Link to="/admin/compliance" className="text-sm font-medium text-link inline-flex items-center gap-1 w-fit">
          <ShieldCheck size={16} aria-hidden="true" /> Compliance details
        </Link>
      </div>
    </Card>
  );
}

// ── Section ────────────────────────────────────────────────────────────────

function ChartsSkeleton() {
  return (
    <div className="grid lg:grid-cols-2 gap-5" aria-hidden="true">
      <div className="glass-card p-5 lg:col-span-2"><div className="skeleton h-72" /></div>
      <div className="glass-card p-5"><div className="skeleton h-80" /></div>
      <div className="glass-card p-5"><div className="skeleton h-80" /></div>
    </div>
  );
}

export { ChartsSkeleton };

export default function OverviewCharts() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    getOperationsAnalytics().then(setData).catch(() => setError('Could not load the performance charts.'));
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
  if (!data) return <ChartsSkeleton />;

  const currentMonth = data.fuel.monthly.at(-1)?.month;
  return (
    <div className="grid lg:grid-cols-2 gap-5 min-w-0">
      <Punctuality data={data.punctuality} />
      <FuelCost data={data.fuel} currentMonth={currentMonth} />
      <Maintenance data={data.maintenance} currentMonth={currentMonth} />
    </div>
  );
}
