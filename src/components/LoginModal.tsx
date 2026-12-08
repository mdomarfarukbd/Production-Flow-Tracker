import React, { useState } from 'react';
import { UserRole } from '../types';
import { AuthSessionUser, loginOnServer } from '../services/storage';
import { TplLogo } from './TplLogo';
import { X, Lock, User, AlertCircle, RotateCcw, Loader2 } from 'lucide-react';

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess: (role: UserRole, username?: string, sessionUser?: AuthSessionUser) => void;
  customLogoSrc?: string;
  companyName?: string;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  isOpen,
  onClose,
  onLoginSuccess,
  customLogoSrc,
  companyName,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUser = username.trim().toLowerCase();
    const cleanPass = password;
    if (!cleanUser || !cleanPass) {
      setError('Please enter both username and password.');
      return;
    }

    setIsSubmitting(true);
    const res = await loginOnServer(cleanUser, cleanPass);
    setIsSubmitting(false);

    if (res.success && res.user) {
      setPassword('');
      onLoginSuccess(res.user.role, res.user.fullName || res.user.username, res.user);
      onClose();
      return;
    }

    setError(res.error || 'Invalid username or password. Please verify your credentials.');
  };

  const handleClear = () => {
    setUsername('');
    setPassword('');
    setError(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-[#04342c] text-white px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <TplLogo variant="white" size="sm" customSrc={customLogoSrc} companyName={companyName} />
          </div>
          <button
            onClick={onClose}
            className="text-white/70 hover:text-white rounded-md p-1 transition-colors"
            disabled={isSubmitting}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleLogin} className="p-6 space-y-4">
          <div className="text-center pb-1">
            <h2 className="text-base font-bold text-slate-800">{companyName || 'TPL'} Workspace Login</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Server-verified workspace login for Admin or Editor roles
            </p>
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-800 rounded-md text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Username
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder="Enter username"
                autoComplete="username"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c] text-slate-800"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="current-password"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c] text-slate-800"
                required
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleClear}
              disabled={isSubmitting}
              className="flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-md border border-slate-300 text-slate-600 hover:bg-slate-50 transition-colors"
              title="Clear input fields"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>

            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2 text-xs font-bold rounded-md bg-[#04342c] text-white hover:bg-[#032620] disabled:opacity-60 transition-all shadow-xs flex items-center justify-center gap-2"
            >
              {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isSubmitting ? 'Verifying...' : 'Login to Workspace'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
