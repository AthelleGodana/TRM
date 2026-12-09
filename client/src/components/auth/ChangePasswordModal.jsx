import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import ErrorMessage from '../common/ErrorMessage';
import PasswordField from './PasswordField';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { changePassword } from '../../services/auth.service';

const MIN = 8;

// Set or change your own password for email sign-in. Changing an existing
// password asks for the current one.
export default function ChangePasswordModal({ open, onClose }) {
  const { session, restore } = useAuth();
  const { toast } = useToast();
  const hasPassword = Boolean(session?.user?.hasPassword);
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setForm({ current: '', next: '', confirm: '' }); setErrors({}); setError(''); }
  }, [open]);

  const submit = async (e) => {
    e.preventDefault();
    const found = {};
    if (hasPassword && !form.current) found.current = 'Please enter your current password.';
    if (form.next.length < MIN) found.next = `Use at least ${MIN} characters.`;
    else if (form.confirm !== form.next) found.confirm = 'The two passwords do not match.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setError('');
    try {
      await changePassword({ currentPassword: hasPassword ? form.current : undefined, newPassword: form.next });
      await restore?.();
      toast.success('You can now sign in with your email and this password.', { title: 'Password saved' });
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save your password.');
    } finally {
      setSaving(false);
    }
  };

  const set = (key) => (value) => { setForm((f) => ({ ...f, [key]: value })); setErrors((x) => ({ ...x, [key]: '' })); };

  return (
    <Modal open={open} onClose={onClose} title={hasPassword ? 'Change password' : 'Set a password'}>
      <p className="text-sm text-muted-foreground mb-4">
        Sign in with <span className="font-medium text-foreground">{session?.user?.email}</span> and this password, or keep using Google.
      </p>
      <ErrorMessage message={error} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {hasPassword && (
          <PasswordField id="pw-current" label="Current password" value={form.current} onChange={set('current')} error={errors.current} />
        )}
        <PasswordField id="pw-new" label="New password" autoComplete="new-password" value={form.next} onChange={set('next')}
          error={errors.next} hint={`At least ${MIN} characters.`} />
        <PasswordField id="pw-confirm" label="Confirm new password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')}
          error={errors.confirm} />
        <button type="submit" disabled={saving} className="btn-primary">{saving ? 'Saving...' : 'Save password'}</button>
      </form>
    </Modal>
  );
}
