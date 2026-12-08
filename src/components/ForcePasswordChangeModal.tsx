import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { AuthSessionUser, changePasswordOnServer } from '../services/storage';

interface ForcePasswordChangeModalProps {
  isOpen: boolean;
  user: AuthSessionUser | null;
  onSuccess: (updatedUser: AuthSessionUser) => void;
  onLogout: () => void;
}

export const ForcePasswordChangeModal: React.FC<ForcePasswordChangeModalProps> = ({
  isOpen,
  user,
  onSuccess,
  onLogout,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  if (!isOpen || !user) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setIsSaving(true);
    const res = await changePasswordOnServer(currentPassword, newPassword);
    setIsSaving(false);

    if (res.success && res.user) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onSuccess(res.user);
    } else {
      setError(res.error || 'Unable to change password.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 backdrop-blur-xs p-4">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
        <div className="bg-[#04342c] text-white px-6 py-4 flex items-center gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0" />
          <div>
            <h2 className="text-sm font-bold">Security Update Required</h2>
            <p className="text-[11px] text-emerald-100">
              Change default password for @{user.username} before continuing
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
            First-time sign-in uses a default password. Set a new private password (at least 6 characters, not a default keyword).
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-800 rounded-md text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
              Current Password
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={e => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
              autoComplete="current-password"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
              New Password
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={e => setNewPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
              autoComplete="new-password"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
              Confirm New Password
            </label>
            <input
              type="password"
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
              autoComplete="new-password"
              required
            />
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onLogout}
              disabled={isSaving}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border border-slate-300 text-slate-600 hover:bg-slate-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>

            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 py-2 px-4 text-xs font-bold rounded-md bg-[#04342c] text-white hover:bg-[#032620] disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
              <span>{isSaving ? 'Updating...' : 'Save New Password'}</span>
              {!isSaving && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
