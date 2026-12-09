import { useEffect, useState } from 'react';
import { CircleAlert, GitMerge } from 'lucide-react';
import ErrorMessage from '../../components/common/ErrorMessage';
import ButtonSelect from '../../components/common/ButtonSelect';
import { mergeOrganization, previewOrganizationMerge } from '../../services/org.service';
import { formatNumber, plural } from '../../utils/format';

const MODEL_LABELS = {
  Membership: 'members', Invitation: 'invitations', AccessRequest: 'access requests', Student: 'passengers', Driver: 'drivers',
  Route: 'routes', PickupPoint: 'pick-up points', Bus: 'vehicles', TripRun: 'trips', Payment: 'payments', GpsLog: 'GPS points',
  FuelRecord: 'fuel records', FuelCard: 'fuel cards', Document: 'documents', ServiceRecord: 'service records',
  MaintenanceSchedule: 'maintenance schedules', DefectReport: 'defect reports', RideBooking: 'ride bookings',
};
const dateFmt = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium' });

// One group of look-alike organisations: choose the one to keep, see what
// moves, type its name, merge. Groups of three or more merge one at a time.
function MergeGroup({ group, onMerged }) {
  const orgs = group.organizations;
  const [keepId, setKeepId] = useState(String(orgs[0].id));
  const [sourceId, setSourceId] = useState(String(orgs[1].id));
  const [preview, setPreview] = useState(null);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [merging, setMerging] = useState(false);
  const keep = orgs.find((o) => String(o.id) === keepId);
  const others = orgs.filter((o) => String(o.id) !== keepId);

  useEffect(() => {
    if (!others.some((o) => String(o.id) === sourceId)) setSourceId(String(others[0].id));
  }, [keepId]); // eslint-disable-line react-hooks/exhaustive-deps -- keep the source valid when the kept one changes

  useEffect(() => {
    setPreview(null);
    setError('');
    if (!sourceId || sourceId === keepId) return;
    previewOrganizationMerge(sourceId, keepId).then(setPreview).catch((err) => setError(err.response?.data?.error || 'Could not preview the merge.'));
  }, [sourceId, keepId]);

  const merge = async (e) => {
    e.preventDefault();
    setError('');
    setMerging(true);
    try {
      await mergeOrganization(sourceId, keepId, confirm.trim());
      onMerged();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not merge.');
      if (err.response?.data?.conflicts) setPreview((p) => p && { ...p, conflicts: err.response.data.conflicts });
    } finally {
      setMerging(false);
    }
  };

  const describe = (o) => `${o.status.toLowerCase()} · ${plural(o.members, 'member')} · ${plural(o.vehicles, 'vehicle')} · ${plural(o.trips, 'trip')} · since ${dateFmt.format(new Date(o.createdAt))}`;
  const blocked = preview?.conflicts?.length > 0;
  const moving = preview ? Object.entries(preview.counts) : [];

  return (
    <li className="glass-card p-4">
      <fieldset>
        <legend className="font-semibold text-foreground">Keep which one?</legend>
        <ButtonSelect ariaLabel="Organisation to keep" size="sm" value={keepId} onChange={setKeepId} columns="flex flex-col gap-2 mt-2"
          options={orgs.map((o) => ({
            value: String(o.id),
            label: <span className="text-left"><span className="font-medium">{o.name}</span> <span className="font-mono text-xs">({o.slug})</span><span className="block text-xs opacity-80">{describe(o)}</span></span>,
          }))} />
      </fieldset>

      {others.length > 1 && (
        <fieldset className="mt-3">
          <legend className="field-label">Merge into it</legend>
          <ButtonSelect ariaLabel="Organisation to merge" size="sm" value={sourceId} onChange={setSourceId}
            options={others.map((o) => ({ value: String(o.id), label: `${o.name} (${o.slug})` }))} />
        </fieldset>
      )}

      <div className="mt-3 text-sm" aria-live="polite">
        {!preview && !error && <div className="skeleton h-10" aria-hidden="true" />}
        {preview && (
          <p className="text-muted-foreground">
            {moving.length === 0 ? `${preview.source.name} has no records; it will just be retired.`
              : <>Moves to <strong className="text-foreground">{preview.target.name}</strong>: {moving.map(([m, n]) => `${formatNumber(n)} ${MODEL_LABELS[m] || m}`).join(', ')}.</>}
            {' '}{preview.source.name} is then retired, and its code <span className="font-mono">{preview.source.slug}</span> leads to {preview.target.name}.
          </p>
        )}
        {blocked && (
          <div role="alert" className="mt-2 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
            <p className="font-semibold flex items-center gap-1.5"><CircleAlert size={16} aria-hidden="true" /> Resolve these first</p>
            <ul className="mt-1 list-disc pl-5">{preview.conflicts.map((c) => <li key={c.label}>{c.label}</li>)}</ul>
            <p className="mt-1 text-xs">Open the organisation and remove or rename the duplicate, then come back.</p>
          </div>
        )}
      </div>
      <ErrorMessage message={error} />

      {preview && !blocked && (
        <form onSubmit={merge} className="mt-3 flex flex-col sm:flex-row gap-2 sm:items-end">
          <div className="flex-1">
            <label htmlFor={`confirm-${group.key}`} className="field-label">Type <strong>{keep.name}</strong> to confirm</label>
            <input id={`confirm-${group.key}`} className="input-field" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          <button type="submit" className="btn-primary" disabled={merging || confirm.trim() !== keep.name} aria-busy={merging}>
            <GitMerge size={16} aria-hidden="true" /> {merging ? 'Merging...' : 'Merge'}
          </button>
        </form>
      )}
    </li>
  );
}

// Organisations that share a name once case, spaces and punctuation are
// ignored ("USIU" and "usiu"). New duplicates are refused at registration.
export default function DuplicatesPanel({ groups, onMerged }) {
  if (!groups?.length) return null;
  return (
    <section id="duplicates" aria-labelledby="dupes-title" className="mb-6">
      <h2 id="dupes-title" className="section-title flex items-center gap-2"><GitMerge size={18} aria-hidden="true" /> Possible duplicates</h2>
      <p className="text-sm text-muted-foreground mt-0.5 mb-3">These look like the same organisation registered more than once. Merge them so everyone shares one set of records.</p>
      <ul className="flex flex-col gap-3">
        {groups.map((g) => <MergeGroup key={g.key} group={g} onMerged={onMerged} />)}
      </ul>
    </section>
  );
}
