import { useEffect, useState } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { Eye, EyeOff, FileSpreadsheet, KeyRound, User, UserPlus } from 'lucide-react';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import ErrorMessage from '../../components/common/ErrorMessage';
import SuccessMessage from '../../components/common/SuccessMessage';
import ButtonSelect from '../../components/common/ButtonSelect';
import Modal from '../../components/common/Modal';
import PasswordField from '../../components/auth/PasswordField';
import { useAuth } from '../../context/AuthContext';
import { refreshOrgSummary } from '../../hooks/useOrgSummary';
import CsvImport from './CsvImport';
import {
  listMembers, updateMemberRole, removeMember, setMemberEmail, setMemberPassword, clearMemberPassword,
  listInvitations, createInvitation, revokeInvitation,
  listAccessRequests, approveAccessRequest, rejectAccessRequest,
  getOrganization, updateSearchListing,
} from '../../services/org.service';

// A readable random password for an admin to hand over, e.g. "tide-maple-4821".
const WORDS = ['amber', 'bridge', 'cedar', 'delta', 'ember', 'falcon', 'garden', 'harbor', 'island', 'jungle', 'kettle', 'lemon',
  'maple', 'nectar', 'orbit', 'pepper', 'quartz', 'river', 'savanna', 'tide', 'umber', 'velvet', 'willow', 'zebra'];
function suggestPassword() {
  const n = new Uint32Array(3);
  crypto.getRandomValues(n);
  return `${WORDS[n[0] % WORDS.length]}-${WORDS[n[1] % WORDS.length]}-${1000 + (n[2] % 9000)}`;
}

// Sets a member's password for email sign-in. The admin tells them it.
function SetPasswordModal({ member, onClose, onSaved }) {
  const name = member ? (member.user.name || `${member.user.firstName} ${member.user.lastName}`) : '';
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (member) { setPassword(suggestPassword()); setError(''); } }, [member]);

  const submit = async (e) => {
    e.preventDefault();
    if (password.length < 8) { setError('Use at least 8 characters.'); return; }
    setSaving(true);
    try {
      await setMemberPassword(member.id, password);
      onSaved(`Password set for ${name}. They sign in with ${member.user.email} and the password you chose.`);
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not set the password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={Boolean(member)} onClose={onClose} title={`Password for ${name}`}>
      <p className="text-sm text-muted-foreground mb-4">
        They will sign in at the sign-in page with <span className="font-medium text-foreground break-all">{member?.user.email}</span> and
        this password. Tell them it in person or by phone. Setting it signs them out of their other devices.
      </p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <PasswordField id="member-password" label="Password" autoComplete="new-password" value={password}
          onChange={(v) => { setPassword(v); setError(''); }} error={error} hint="At least 8 characters. You can type your own." />
        <button type="button" className="btn-ghost btn-sm self-start -ml-3" onClick={() => setPassword(suggestPassword())}>Suggest another</button>
        <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving...' : 'Set password'}</button>
      </form>
    </Modal>
  );
}

// Whether people asking for access can find this organisation by
// searching its name. Hidden, they need the code or an invitation.
function SearchListingCard({ slug }) {
  const [listed, setListed] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    getOrganization().then((d) => setListed(d.organization.listedInSearch)).catch(() => setError('Could not load this setting.'));
  }, []);

  const toggle = async (value) => {
    setError('');
    setSaving(true);
    try {
      setListed((await updateSearchListing(value)).listedInSearch);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save this setting.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="glass-card p-5" aria-labelledby="listing-title">
      <h2 id="listing-title" className="section-title flex items-center gap-2 mb-1">
        {listed === false ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />} How people find you
      </h2>
      {listed === null && !error ? <div className="skeleton h-12 mt-2" aria-hidden="true" /> : (
        <>
          <div className={`flex items-start gap-3 mt-2 min-h-11 ${saving ? 'opacity-60' : ''}`}>
            <input id="listed-in-search" type="checkbox" className="w-5 h-5 mt-0.5 accent-primary-600 cursor-pointer"
              checked={Boolean(listed)} disabled={saving || listed === null} aria-describedby="listed-in-search-hint"
              onChange={(e) => toggle(e.target.checked)} />
            <div className="text-sm">
              <label htmlFor="listed-in-search" className="font-medium text-foreground cursor-pointer">Show in search</label>
              <p id="listed-in-search-hint" className="text-muted-foreground">
                {listed
                  ? 'People signing up can find your organisation by typing its name, then ask to join. You approve every request.'
                  : <>Hidden. People need your code <span className="font-mono text-foreground">{slug}</span> or an invitation to ask to join.</>}
              </p>
            </div>
          </div>
          <ErrorMessage message={error} />
        </>
      )}
    </section>
  );
}

export default function Members() {
  return (
    <Routes>
      <Route index element={<People />} />
      <Route path="import" element={<CsvImport />} />
    </Routes>
  );
}

// People & Access (ORG_ADMIN): invite people by email with a role, review
// access requests, change roles and remove members. Role options come from
// the session, i.e. only the roles this organisation's profile allows.
function People() {
  const { session } = useAuth();
  const roles = session.organization.roles;
  const roleOptions = roles.map((r) => ({ value: r.role, label: r.label }));
  const labelFor = (role) => roles.find((r) => r.role === role)?.label || role;

  const [members, setMembers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [invite, setInvite] = useState({ email: '', role: '' });
  const [inviteError, setInviteError] = useState('');
  const [approveRole, setApproveRole] = useState({});
  const [claimEmail, setClaimEmail] = useState({});
  const [confirmRemove, setConfirmRemove] = useState(null);
  const [passwordFor, setPasswordFor] = useState(null);

  const load = () => Promise.all([listMembers(), listInvitations(), listAccessRequests()])
    .then(([m, i, r]) => { setMembers(m.members); setInvitations(i.invitations); setRequests(r.requests); })
    .catch(() => setError('Could not load people.'))
    .finally(() => setLoading(false));
  useEffect(() => { load(); }, []);

  const run = async (fn, success) => {
    setError(''); setNotice('');
    try {
      await fn();
      if (success) setNotice(success);
      await load();
      refreshOrgSummary();
      return true;
    } catch (err) {
      setError(err.response?.data?.error || 'That did not work. Please try again.');
      return false;
    }
  };

  const sendInvite = (e) => {
    e.preventDefault();
    if (!invite.role) { setInviteError('Choose a role.'); return; }
    setInviteError('');
    run(() => createInvitation(invite), `Invitation sent to ${invite.email}. They can sign in with that Google account.`)
      .then((ok) => ok && setInvite({ email: '', role: '' }));
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">People &amp; Access</h1>
          <p className="page-subtitle">
            Organisation code for access requests: <span className="font-mono font-medium text-foreground">{session.organization.slug}</span>
          </p>
        </div>
        <Link to="import" className="btn-secondary">
          <FileSpreadsheet size={18} aria-hidden="true" /> Import CSV
        </Link>
      </div>

      <ErrorMessage message={error} />
      <SuccessMessage message={notice} />

      {loading ? <LoadingSpinner label="Loading people..." /> : (
        <div className="grid lg:grid-cols-5 gap-5 items-start">
          <div className="lg:col-span-2 flex flex-col gap-5">
            <SearchListingCard slug={session.organization.slug} />
            {requests.length > 0 && (
              <section className="glass-card p-5 border-amber-300 dark:border-amber-500/40" aria-labelledby="requests-title">
                <h2 id="requests-title" className="section-title mb-1">Waiting for access ({requests.length})</h2>
                <p className="text-sm text-muted-foreground mb-4">Check the role they asked for (you can change it), then approve or reject.</p>
                <ul className="flex flex-col divide-y divide-border">
                  {requests.map((r) => (
                    <li key={r.id} className="py-4 first:pt-0 last:pb-0 text-sm">
                      <p className="font-medium text-foreground">{r.user.name}</p>
                      <p className="text-muted-foreground break-all">{r.user.email}</p>
                      {r.requestedRole && (
                        <p className="mt-1 text-foreground">Asked to join as <span className="badge-info">{labelFor(r.requestedRole)}</span></p>
                      )}
                      {r.message && <p className="mt-1 text-muted-foreground italic">“{r.message}”</p>}
                      <div className="mt-3 flex flex-col gap-2">
                        <ButtonSelect ariaLabel={`Role to grant ${r.user.name}`} options={roleOptions} size="sm"
                          value={approveRole[r.id] || r.requestedRole || ''} onChange={(role) => setApproveRole({ ...approveRole, [r.id]: role })} />
                        <div className="flex gap-2">
                          <button type="button" disabled={!(approveRole[r.id] || r.requestedRole)} className="btn-primary flex-1"
                            onClick={() => run(() => approveAccessRequest(r.id, approveRole[r.id] || r.requestedRole), `${r.user.name} can now sign in.`)}>
                            Approve<span className="sr-only"> {r.user.name}</span>
                          </button>
                          <button type="button" className="btn-secondary flex-1"
                            onClick={() => run(() => rejectAccessRequest(r.id), 'Request rejected.')}>Reject<span className="sr-only"> {r.user.name}</span></button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="glass-card p-5" aria-labelledby="invite-title">
              <h2 id="invite-title" className="section-title flex items-center gap-2 mb-4">
                <UserPlus size={18} aria-hidden="true" /> Invite someone
              </h2>
              <form onSubmit={sendInvite} className="flex flex-col gap-4">
                <div>
                  <label htmlFor="invite-email" className="field-label">Google email</label>
                  <input id="invite-email" type="email" required autoComplete="off" placeholder="name@gmail.com" className="input-field"
                    value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
                </div>
                <fieldset>
                  <legend className="field-label">Role</legend>
                  <ButtonSelect ariaLabel="Role" options={roleOptions} value={invite.role}
                    onChange={(role) => { setInvite({ ...invite, role }); setInviteError(''); }} size="sm" />
                  {inviteError && <p role="alert" className="field-error">{inviteError}</p>}
                </fieldset>
                <button type="submit" className="btn-primary">Send invitation</button>
              </form>
              {invitations.length > 0 && (
                <>
                  <h3 className="text-sm font-semibold text-foreground mt-6 mb-1">Pending invitations ({invitations.length})</h3>
                  <ul className="divide-y divide-border">
                    {invitations.map((i) => (
                      <li key={i.id} className="py-2 flex items-center justify-between gap-2 text-sm">
                        <span className="min-w-0">
                          <span className="block truncate text-foreground">{i.email}</span>
                          <span className="flex gap-1 mt-0.5">
                            <span className="badge-neutral">{labelFor(i.role)}</span>
                            {i.metadata?.children?.length > 0 && (
                              <span className="badge-info">{i.metadata.children.length} {i.metadata.children.length === 1 ? 'child' : 'children'}</span>
                            )}
                            {i.expired && <span className="badge-warning">Expired</span>}
                          </span>
                        </span>
                        <button type="button" className="btn-ghost btn-sm text-danger shrink-0"
                          aria-label={`Revoke invitation for ${i.email}`}
                          onClick={() => run(() => revokeInvitation(i.id), 'Invitation revoked.')}>Revoke</button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          <section className="glass-card p-5 lg:col-span-3" aria-labelledby="members-title">
            <h2 id="members-title" className="section-title mb-2">Members ({members.length})</h2>
            <ul className="flex flex-col divide-y divide-border">
              {members.map((m) => {
                const name = m.user.name || `${m.user.firstName} ${m.user.lastName}`;
                const isMe = m.user.id === session.user.id;
                return (
                  <li key={m.id} className="py-3 text-sm">
                    <div className="flex items-center gap-3">
                      {m.user.picture
                        ? <img src={m.user.picture} alt="" width={36} height={36} className="w-9 h-9 rounded-full" referrerPolicy="no-referrer" />
                        : (
                          <span className="w-9 h-9 rounded-full bg-muted text-muted-foreground flex items-center justify-center" aria-hidden="true">
                            <User size={18} />
                          </span>
                        )}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-foreground truncate">{name}{isMe && ' (you)'}</p>
                        <p className="text-xs text-muted-foreground truncate">{m.user.email || 'No email yet'}</p>
                      </div>
                      {m.user.hasPassword && <span className="badge-info" title="Can sign in with a password">Password</span>}
                      <span className="badge-neutral">{labelFor(m.role)}</span>
                    </div>
                    {!isMe && (
                      <div className="mt-2 flex flex-col gap-2 pl-12">
                        <ButtonSelect ariaLabel={`Role for ${name}`} options={roleOptions} size="sm" value={m.role}
                          onChange={(role) => role !== m.role && run(() => updateMemberRole(m.id, role), `${name} is now ${labelFor(role)}.`)} />
                        {!m.user.googleLinked && (
                          <div className="flex gap-2">
                            <label htmlFor={`claim-${m.id}`} className="sr-only">Google email for {name}</label>
                            <input id={`claim-${m.id}`} type="email" placeholder="Their Google email" className="input-field flex-1"
                              value={claimEmail[m.id] ?? m.user.email ?? ''}
                              onChange={(e) => setClaimEmail({ ...claimEmail, [m.id]: e.target.value })} />
                            <button type="button" className="btn-secondary"
                              onClick={() => run(() => setMemberEmail(m.id, claimEmail[m.id]), 'Email saved.')}>Save<span className="sr-only"> email for {name}</span></button>
                          </div>
                        )}
                        {m.user.email && (
                          <div className="flex flex-wrap gap-x-2">
                            <button type="button" className="btn-ghost btn-sm -ml-3" onClick={() => setPasswordFor(m)}>
                              <KeyRound size={16} aria-hidden="true" /> {m.user.hasPassword ? 'Change password' : 'Set password'}<span className="sr-only"> for {name}</span>
                            </button>
                            {m.user.hasPassword && (
                              <button type="button" className="btn-ghost btn-sm"
                                onClick={() => run(() => clearMemberPassword(m.id), `${name} can no longer sign in with a password.`)}>
                                Turn off password<span className="sr-only"> for {name}</span>
                              </button>
                            )}
                          </div>
                        )}
                        {confirmRemove === m.id ? (
                          <div className="flex gap-2">
                            <button type="button" className="btn-danger flex-1"
                              onClick={() => run(() => removeMember(m.id), `${name} was removed.`)}>Confirm removal</button>
                            <button type="button" className="btn-secondary flex-1" onClick={() => setConfirmRemove(null)}>Cancel</button>
                          </div>
                        ) : (
                          <button type="button" className="btn-ghost btn-sm self-start -ml-3 text-danger" onClick={() => setConfirmRemove(m.id)}>
                            Remove from organisation
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}
      <SetPasswordModal member={passwordFor} onClose={() => setPasswordFor(null)}
        onSaved={(msg) => { setError(''); setNotice(msg); load(); }} />
    </div>
  );
}
