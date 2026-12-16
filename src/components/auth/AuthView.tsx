import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  TrendingUp,
  User,
  Utensils,
} from 'lucide-react';
import { api } from '../../api/client';
import type { AuthUser } from '../../types';
import { BrandLogo } from '../BrandLogo';

type AuthMode = 'signin' | 'signup' | 'forgot';

interface AuthViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const AuthView: React.FC<AuthViewProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('signin');

  // Sign In state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Sign Up state
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  // Forgot Password state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotFullName, setForgotFullName] = useState('');
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Shared UX state
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    if (nextMode !== 'signin') {
      setSuccessMsg(null);
    }
    if (nextMode === 'forgot') {
      setResetToken(null);
      setNewPassword('');
      setConfirmNewPassword('');
      if (loginEmail && !forgotEmail) {
        setForgotEmail(loginEmail);
      }
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedEmail = loginEmail.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (!loginPassword) {
      setErrorMsg('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.login({
        email: trimmedEmail,
        password: loginPassword,
        remember_me: rememberMe,
      });
      onAuthenticated(res.user);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = signupEmail.trim().toLowerCase();

    if (trimmedName.length < 2) {
      setErrorMsg('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (signupPassword.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    if (signupPassword !== confirmPassword) {
      setErrorMsg('Password and confirm password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.register({
        full_name: trimmedName,
        email: trimmedEmail,
        password: signupPassword,
        confirm_password: confirmPassword,
      });
      setLoginEmail(res.user.email);
      setLoginPassword('');
      setSignupPassword('');
      setConfirmPassword('');
      setFullName('');
      setSignupEmail('');
      setMode('signin');
      setSuccessMsg(res.message || 'Account created successfully. Please sign in.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedEmail = forgotEmail.trim().toLowerCase();
    const trimmedName = forgotFullName.trim();

    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setErrorMsg('Please enter your registered email address.');
      return;
    }
    if (!trimmedName) {
      setErrorMsg('Please enter the full name on your account.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.forgotPassword({
        email: trimmedEmail,
        full_name: trimmedName,
      });
      setResetToken(res.reset_token);
      setSuccessMsg(res.message);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!resetToken) {
      setErrorMsg('Verification session expired. Please restart recovery.');
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.resetPassword({
        email: forgotEmail.trim().toLowerCase(),
        reset_token: resetToken,
        new_password: newPassword,
        confirm_password: confirmNewPassword,
      });
      setLoginEmail(forgotEmail.trim().toLowerCase());
      setLoginPassword('');
      setResetToken(null);
      setNewPassword('');
      setConfirmNewPassword('');
      setForgotFullName('');
      setMode('signin');
      setSuccessMsg(res.message || 'Password updated. You can now sign in.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F3] text-[#1C2A22] lg:grid lg:grid-cols-12">
      {/* Left Brand Column */}
      <aside className="flex flex-col justify-between bg-[#133A27] px-8 py-10 text-emerald-50 lg:col-span-5 lg:px-12 lg:py-14">
        <div>
          <div className="flex items-center gap-3.5">
            <BrandLogo size={46} className="shrink-0" />
            <div>
              <div className="text-xl font-bold tracking-tight text-white">MealMetrics</div>
              <div className="text-xs font-medium text-teal-300">
                Smart Canteen Intelligence
              </div>
            </div>
          </div>

          <div className="mt-10 max-w-md">
            <p className="text-xs font-semibold uppercase tracking-widest text-orange-300">
              Smart Canteen Food Waste Planner
            </p>
            <h1 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Predict Smarter. Prepare Better. Waste Less.
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-emerald-100/80">
              An intelligent food demand forecasting, preparation planning and waste optimization platform built for campus and institutional canteens.
            </p>
          </div>

          <div className="mt-10 space-y-4 max-w-md">
            <div className="flex items-start gap-3 rounded-xl border border-[#22543B] bg-[#184630]/80 p-4">
              <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-teal-300" />
              <div>
                <div className="text-sm font-semibold text-white">
                  Censoring-Aware Demand Forecasting
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-emerald-100/75">
                  Rolling, seasonal, and Random Forest models account for early sell-outs instead of under-counting true demand.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-[#22543B] bg-[#184630]/80 p-4">
              <Utensils className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" />
              <div>
                <div className="text-sm font-semibold text-white">
                  Shelf-Life Safe Preparation Plans
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-emerald-100/75">
                  Optimal batch recommendations balance waste cost against lost-sales penalties in Indian Rupees (₹).
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-[#22543B] bg-[#184630]/80 p-4">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-300" />
              <div>
                <div className="text-sm font-semibold text-white">
                  Protected Manager Operations
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-emerald-100/75">
                  Menu rules, preparation overrides, event adjustments, and executive exports require authenticated access.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-10 border-t border-[#22543B] pt-5 text-xs text-emerald-200/70">
          MealMetrics · Smart Canteen Food Waste Planner · INR (₹) Operations
        </div>
      </aside>

      {/* Right Authentication Form Column */}
      <main className="flex flex-col items-center justify-center px-5 py-10 sm:px-8 lg:col-span-7 lg:px-14">
        <div className="w-full max-w-md">
          {/* Mode Switcher Tabs for Sign In / Sign Up */}
          {mode !== 'forgot' && (
            <div
              className="mb-6 grid grid-cols-2 rounded-xl border border-[#E5E0D5] bg-[#F4F0E6] p-1"
              role="tablist"
              aria-label="Authentication Mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                onClick={() => switchMode('signin')}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  mode === 'signin'
                    ? 'bg-white text-[#133A27] shadow-sm'
                    : 'text-[#5A6B61] hover:text-[#1C2A22]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => switchMode('signup')}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  mode === 'signup'
                    ? 'bg-white text-[#133A27] shadow-sm'
                    : 'text-[#5A6B61] hover:text-[#1C2A22]'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-[#E5E0D5] bg-white p-6 shadow-sm sm:p-8">
            {mode === 'signin' && (
              <>
                <div className="mb-6">
                  <h2 className="text-xl font-bold tracking-tight text-[#133A27]">
                    Sign in to MealMetrics
                  </h2>
                  <p className="mt-1 text-xs text-[#5A6B61]">
                    Access your canteen demand forecasts, preparation planner, and reports.
                  </p>
                </div>

                {successMsg && (
                  <div
                    role="status"
                    className="mb-4 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" />
                    <span>{successMsg}</span>
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                  >
                    {errorMsg}
                  </div>
                )}

                <form onSubmit={handleSignIn} className="space-y-4" noValidate>
                  <div>
                    <label
                      htmlFor="signin-email"
                      className="block text-xs font-medium text-[#33463B]"
                    >
                      Email address
                    </label>
                    <div className="relative mt-1.5">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                      <input
                        id="signin-email"
                        type="email"
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="manager@canteen.edu"
                        className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="signin-password"
                        className="block text-xs font-medium text-[#33463B]"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-semibold text-[#0F766E] hover:text-[#115E59]"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative mt-1.5">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                      <input
                        id="signin-password"
                        type={showLoginPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-10 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword((s) => !s)}
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#6B7B72] hover:text-[#1C2A22]"
                      >
                        {showLoginPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#33463B]">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="h-4 w-4 rounded border-[#DDD6C8] accent-[#0F766E]"
                    />
                    <span>Remember me on this browser for 30 days</span>
                  </label>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#166534] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
                  </button>
                </form>

                <div className="mt-6 border-t border-[#EAE5DA] pt-4 text-center text-xs text-[#5A6B61]">
                  New to MealMetrics?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-semibold text-[#0F766E] hover:text-[#115E59]"
                  >
                    Create an account
                  </button>
                </div>
              </>
            )}

            {mode === 'signup' && (
              <>
                <div className="mb-6">
                  <h2 className="text-xl font-bold tracking-tight text-[#133A27]">
                    Create your MealMetrics account
                  </h2>
                  <p className="mt-1 text-xs text-[#5A6B61]">
                    Register to manage canteen menus, demand forecasts, and preparation plans.
                  </p>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                  >
                    {errorMsg}
                  </div>
                )}

                <form onSubmit={handleSignUp} className="space-y-4" noValidate>
                  <div>
                    <label
                      htmlFor="signup-name"
                      className="block text-xs font-medium text-[#33463B]"
                    >
                      Full name
                    </label>
                    <div className="relative mt-1.5">
                      <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                      <input
                        id="signup-name"
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Aarav Sharma"
                        className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-email"
                      className="block text-xs font-medium text-[#33463B]"
                    >
                      Email address
                    </label>
                    <div className="relative mt-1.5">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                      <input
                        id="signup-email"
                        type="email"
                        autoComplete="email"
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="manager@canteen.edu"
                        className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-password"
                      className="block text-xs font-medium text-[#33463B]"
                    >
                      Password
                    </label>
                    <div className="relative mt-1.5">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                      <input
                        id="signup-password"
                        type={showSignupPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={signupPassword}
                        onChange={(e) => setSignupPassword(e.target.value)}
                        placeholder="Minimum 8 characters"
                        className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-10 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignupPassword((s) => !s)}
                        aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#6B7B72] hover:text-[#1C2A22]"
                      >
                        {showSignupPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-confirm"
                      className="block text-xs font-medium text-[#33463B]"
                    >
                      Confirm password
                    </label>
                    <div className="relative mt-1.5">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                      <input
                        id="signup-confirm"
                        type={showSignupPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter your password"
                        className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                        required
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#166534] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>{submitting ? 'Creating Account...' : 'Create Account'}</span>
                  </button>
                </form>

                <div className="mt-6 border-t border-[#EAE5DA] pt-4 text-center text-xs text-[#5A6B61]">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className="font-semibold text-[#0F766E] hover:text-[#115E59]"
                  >
                    Sign In
                  </button>
                </div>
              </>
            )}

            {mode === 'forgot' && (
              <>
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] hover:text-[#115E59]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to Sign In</span>
                </button>

                <div className="mb-5">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-5 w-5 text-[#EA580C]" />
                    <h2 className="text-xl font-bold tracking-tight text-[#133A27]">
                      Reset your password
                    </h2>
                  </div>
                  <p className="mt-1 text-xs text-[#5A6B61]">
                    {resetToken
                      ? 'Identity verified. Choose a new password for your MealMetrics account.'
                      : 'Confirm your registered email address and full name to reset your password.'}
                  </p>
                </div>

                {successMsg && (
                  <div
                    role="status"
                    className="mb-4 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" />
                    <span>{successMsg}</span>
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                  >
                    {errorMsg}
                  </div>
                )}

                {!resetToken ? (
                  <form onSubmit={handleForgotVerify} className="space-y-4" noValidate>
                    <div>
                      <label
                        htmlFor="forgot-email"
                        className="block text-xs font-medium text-[#33463B]"
                      >
                        Registered email address
                      </label>
                      <div className="relative mt-1.5">
                        <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                        <input
                          id="forgot-email"
                          type="email"
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          placeholder="manager@canteen.edu"
                          className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="forgot-name"
                        className="block text-xs font-medium text-[#33463B]"
                      >
                        Registered full name
                      </label>
                      <div className="relative mt-1.5">
                        <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                        <input
                          id="forgot-name"
                          type="text"
                          value={forgotFullName}
                          onChange={(e) => setForgotFullName(e.target.value)}
                          placeholder="Enter your full name"
                          className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                          required
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#115E59] disabled:opacity-60"
                    >
                      {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>{submitting ? 'Verifying...' : 'Verify Account'}</span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleResetPassword} className="space-y-4" noValidate>
                    <div>
                      <label
                        htmlFor="reset-password"
                        className="block text-xs font-medium text-[#33463B]"
                      >
                        New password
                      </label>
                      <div className="relative mt-1.5">
                        <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                        <input
                          id="reset-password"
                          type="password"
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimum 8 characters"
                          className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reset-confirm"
                        className="block text-xs font-medium text-[#33463B]"
                      >
                        Confirm new password
                      </label>
                      <div className="relative mt-1.5">
                        <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7B72]" />
                        <input
                          id="reset-confirm"
                          type="password"
                          autoComplete="new-password"
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          placeholder="Re-enter new password"
                          className="w-full rounded-lg border border-[#DDD6C8] bg-white py-2.5 pl-9 pr-3 text-sm text-[#1C2A22] focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                          required
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#166534] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60"
                    >
                      {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>{submitting ? 'Updating Password...' : 'Update Password'}</span>
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
