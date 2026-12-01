import { useState } from 'react';
import { X, Lock, Smartphone, Mail } from 'lucide-react';
import { apiFetch, type User } from '../lib/api';

interface Props {
  onClose: () => void;
  onAuthSuccess: (user: User) => void;
}

export function AuthModal({ onClose, onAuthSuccess }: Props) {
  const [mode, setMode] = useState<'login' | 'register' | 'otp'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('9876543210');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [devMockOtp, setDevMockOtp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = mode === 'login' ? { email, password } : { name, email, password };
      const res = await apiFetch<{ user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onAuthSuccess(res.user);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestOtp() {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ devMockOtp?: string }>('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setOtpSent(true);
      setDevMockOtp(res.devMockOtp ?? null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ user: User }>('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone, code: otpCode, name: name || undefined }),
      });
      onAuthSuccess(res.user);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold">
            {mode === 'login'
              ? 'Student / Admin Sign In'
              : mode === 'register'
                ? 'Create Account'
                : 'Mobile OTP Sign In'}
          </h2>
          <button onClick={onClose} className="rounded p-1 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-100 p-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => { setMode('login'); setError(null); }}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 ${mode === 'login' ? 'bg-white shadow' : ''}`}
          >
            <Lock className="h-3.5 w-3.5" /> Login
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setError(null); }}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 ${mode === 'register' ? 'bg-white shadow' : ''}`}
          >
            <Mail className="h-3.5 w-3.5" /> Sign Up
          </button>
          <button
            type="button"
            onClick={() => { setMode('otp'); setError(null); }}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 ${mode === 'otp' ? 'bg-white shadow' : ''}`}
          >
            <Smartphone className="h-3.5 w-3.5" /> Mobile OTP
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</div>
        )}

        {mode !== 'otp' ? (
          <form onSubmit={handleEmailSubmit} className="space-y-3">
            {mode === 'register' && (
              <input
                type="text"
                placeholder="Full Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            )}
            <input
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              disabled={loading}
              className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>

            {mode === 'login' && (
              <div className="mt-3 flex gap-2 border-t pt-3 text-xs">
                <button
                  type="button"
                  onClick={() => { setEmail('student@edtech.test'); setPassword('Student@123'); }}
                  className="flex-1 rounded border border-slate-300 py-1.5 hover:bg-slate-50"
                >
                  Fill Seed Student
                </button>
                <button
                  type="button"
                  onClick={() => { setEmail('admin@edtech.test'); setPassword('Admin@123'); }}
                  className="flex-1 rounded border border-slate-300 py-1.5 hover:bg-slate-50"
                >
                  Fill Seed Admin
                </button>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="10-digit mobile number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={handleRequestOtp}
                disabled={loading}
                className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-900"
              >
                Send OTP
              </button>
            </div>
            {devMockOtp && (
              <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
                Mocked SMS OTP: <strong className="font-mono">{devMockOtp}</strong> (also logged in backend console)
              </div>
            )}
            {otpSent && (
              <>
                <input
                  type="text"
                  placeholder="Enter 6-digit OTP"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  disabled={loading}
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  Verify & Sign In
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
