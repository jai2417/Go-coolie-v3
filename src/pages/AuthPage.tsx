import React, { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, KeyRound, Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { isInitialOAuthCallback, isSupabaseConfigured } from '../lib/supabase';
import { AuthLoadingOverlay } from '../components/AuthLoadingOverlay';
import { PasswordInput } from '../components/PasswordInput';
import { PhoneEmailButton, type PhoneEmailStatus } from '../components/PhoneEmailButton';
import type { CustomerProfile, WorkerProfile } from '../types';

const PROFESSION_OPTIONS = [
  { slug: 'ac', label: 'AC Repair & HVAC' },
  { slug: 'plumb', label: 'Plumbing' },
  { slug: 'elec', label: 'Electrical Work' },
  { slug: 'wash', label: 'Washing Machine Repair' },
  { slug: 'clean', label: 'House Cleaning' },
  { slug: 'cook', label: 'Cooking' },
  { slug: 'carp', label: 'Carpentry' },
  { slug: 'paint', label: 'Painting' },
  { slug: 'pest', label: 'Pest Control' },
  { slug: 'other', label: 'Other (Custom Profession)' },
];

interface AuthPageProps {
  fixedRole?: 'customer' | 'worker';
}

export const AuthPage: React.FC<AuthPageProps> = ({ fixedRole }) => {
  const [params] = useSearchParams();
  const role: 'customer' | 'worker' =
    fixedRole || (params.get('role') === 'worker' ? 'worker' : 'customer');
  const initialMode = params.get('mode') === 'register' ? 'register' : 'login';

  const {
    session,
    loading: authLoading,
    oauthError,
    clearOauthError,
    phoneEmail,
    loginWithEmail,
    loginWithPhoneEmail,
    registerWithPhoneEmail,
    resetPasswordWithPhoneEmail,
    loginWithGoogle,
    sendPasswordResetEmail,
  } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [authTab, setAuthTab] = useState<'phone' | 'email'>(() =>
    initialMode === 'register' ? 'phone' : 'email'
  );
  const [emailModeOverride, setEmailModeOverride] = useState<'login' | 'register' | null>(null);
  const emailMode = emailModeOverride ?? initialMode;
  const setEmailMode = setEmailModeOverride;
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotChannel, setForgotChannel] = useState<'email' | 'mobile'>('email');

  // Phone.Email OTP verification state
  const usePhoneEmail = Boolean(phoneEmail.enabled && phoneEmail.clientId);
  const [peStatus, setPeStatus] = useState<PhoneEmailStatus>('not_verified');
  const [emailPeStatus, setEmailPeStatus] = useState<PhoneEmailStatus>('not_verified');

  // Registration & login form state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [cityArea, setCityArea] = useState('');
  const [serviceSlug, setServiceSlug] = useState('ac');
  const [customProfession, setCustomProfession] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Forgot password fields
  const [resetEmail, setResetEmail] = useState('');
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [resetPhoneEmailUrl, setResetPhoneEmailUrl] = useState<string | null>(null);
  const [resetPeStatus, setResetPeStatus] = useState<PhoneEmailStatus>('not_verified');
  const [resetPhoneError, setResetPhoneError] = useState<string | null>(null);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');

  const isOAuthCallback =
    isInitialOAuthCallback ||
    (typeof window !== 'undefined' &&
      (window.location.hash.includes('access_token=') ||
        window.location.search.includes('code=')));

  if (session) {
    if (session.role === 'admin') return <Navigate to="/admin/dashboard" replace />;
    const prof = session.user as CustomerProfile | WorkerProfile;
    if (!prof?.mobile_verified || !prof?.phone) {
      return <Navigate to="/verify-mobile" replace />;
    }
    if (session.role === 'worker') {
      const w = prof as WorkerProfile;
      return <Navigate to={w.city_area?.trim() ? '/worker/dashboard' : '/worker/onboarding'} replace />;
    }
    return <Navigate to="/customer/home" replace />;
  }

  if (authLoading && isOAuthCallback) {
    return (
      <AuthLoadingOverlay
        title="Signing you in with Google..."
        subtitle="Verifying your Google account and loading your Go Coolie workspace"
      />
    );
  }

  if (googleLoading) {
    return (
      <AuthLoadingOverlay
        title="Connecting to Google..."
        subtitle="Redirecting you safely to Google Sign-In"
      />
    );
  }

  function navigateAfterVerifiedAuth(user: CustomerProfile | WorkerProfile) {
    if (role === 'worker') {
      const w = user as WorkerProfile;
      navigate(w.city_area?.trim() ? '/worker/dashboard' : '/worker/onboarding', { replace: true });
    } else {
      navigate('/customer/home', { replace: true });
    }
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || emailMode !== 'login') return;
    setFormError(null);
    clearOauthError();

    setSubmitting(true);
    try {
      await loginWithEmail(role, email.trim(), password);
      toast('Welcome back to Go Coolie!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setFormError(msg);
      toast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleForgotEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!resetEmail.trim() || submitting) return;
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(role, resetEmail.trim());
      setResetEmailSent(true);
      toast('Password reset link sent to your email!', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to send reset link', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleForgotMobileReset(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !resetPhoneEmailUrl) return;
    setResetPhoneError(null);
    if (resetNewPassword.length < 6) {
      toast('New password must be at least 6 characters', 'error');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      toast('New password and confirm password do not match', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await resetPasswordWithPhoneEmail(role, resetPhoneEmailUrl, resetNewPassword);
      toast('Password updated! You can now sign in with your new password.', 'success');
      setForgotMode(false);
      setResetPhoneEmailUrl(null);
      setResetPeStatus('not_verified');
      setResetPhoneError(null);
      setResetNewPassword('');
      setResetConfirmPassword('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Password reset failed';
      setResetPhoneError(msg);
      setResetPhoneEmailUrl(null);
      setResetPeStatus('not_verified');
      toast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogle() {
    if (googleLoading || submitting) return;
    clearOauthError();
    setFormError(null);
    setGoogleLoading(true);
    try {
      await loginWithGoogle(role);
    } catch (err) {
      setGoogleLoading(false);
      toast(err instanceof Error ? err.message : 'Google sign-in unavailable', 'warning');
    }
  }

  if (forgotMode) {
    return (
      <div className="min-h-screen bg-parchment flex flex-col justify-center p-4 sm:p-6">
        <div className="max-w-md w-full mx-auto gc-card p-6 sm:p-8 animate-fade-up">
          <button
            type="button"
            onClick={() => {
              setForgotMode(false);
              setResetEmailSent(false);
              setResetPhoneEmailUrl(null);
              setResetPeStatus('not_verified');
              setResetPhoneError(null);
            }}
            className="w-9 h-9 rounded-md bg-gold-light text-walnut inline-flex items-center justify-center mb-5"
            aria-label="Back to sign in"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-md bg-gold-light text-walnut flex items-center justify-center">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl text-walnut leading-none">Reset Password</h1>
              <p className="text-xs text-mid mt-1">
                {role === 'worker' ? 'Worker / Partner Account' : 'Customer Account'}
              </p>
            </div>
          </div>

          <div className="flex border-b border-border mb-5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setForgotChannel('email')}
              className={`flex-1 pb-2.5 border-b-2 transition-colors ${
                forgotChannel === 'email'
                  ? 'border-gold text-walnut'
                  : 'border-transparent text-muted'
              }`}
            >
              ✉️ Email Link
            </button>
            <button
              type="button"
              onClick={() => setForgotChannel('mobile')}
              className={`flex-1 pb-2.5 border-b-2 transition-colors ${
                forgotChannel === 'mobile'
                  ? 'border-gold text-walnut'
                  : 'border-transparent text-muted'
              }`}
            >
              📱 Mobile OTP
            </button>
          </div>

          {forgotChannel === 'email' ? (
            resetEmailSent ? (
              <div className="p-4 rounded-lg bg-sage-light border border-sage text-xs text-sage-d space-y-2">
                <div className="font-bold">Reset email sent!</div>
                <p>
                  Check your inbox for <strong>{resetEmail}</strong> and follow the link to set a new
                  password.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(false);
                    setResetEmailSent(false);
                  }}
                  className="text-walnut font-bold underline"
                >
                  Return to sign in
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotEmailSubmit} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                    Registered Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    className="gc-input"
                    placeholder="you@example.com"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="gc-btn-gold w-full py-3.5 text-sm inline-flex items-center justify-center gap-2"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{submitting ? 'Sending Reset Link...' : 'Send Password Reset Email'}</span>
                </button>
              </form>
            )
          ) : !usePhoneEmail ? (
            <div className="p-4 rounded-lg border border-terra/30 bg-terra-light text-xs text-terra space-y-2">
              <div className="font-bold">Phone.Email verification is unavailable</div>
              <p>
                Set <code>VITE_PHONE_EMAIL_CLIENT_ID</code> in <code>.env</code> to enable mobile
                OTP password recovery via Phone.Email.
              </p>
            </div>
          ) : !resetPhoneEmailUrl ? (
            <div className="space-y-4">
              <p className="text-xs text-mid leading-relaxed">
                Verify your registered mobile number using Phone.Email OTP to set a new password.
              </p>

              {resetPeStatus === 'in_progress' && (
                <div
                  role="status"
                  className="p-3 rounded-[12px] bg-gold-light border border-gold-medium text-walnut text-xs font-semibold flex items-center gap-2"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-gold shrink-0" />
                  <span>Completing Phone.Email verification...</span>
                </div>
              )}

              {resetPhoneError && (
                <div
                  role="alert"
                  className="p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold flex items-start gap-2"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{resetPhoneError}</span>
                </div>
              )}

              <PhoneEmailButton
                clientId={phoneEmail.clientId}
                mode="login"
                variant="button"
                fullWidth
                buttonLabel={
                  resetPeStatus === 'failed'
                    ? 'Retry Phone.Email Verification'
                    : 'Verify Mobile with Phone.Email'
                }
                buttonClassName="gc-btn-gold w-full py-3.5 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60"
                onStatusChange={(nextStatus) => {
                  setResetPeStatus(nextStatus);
                  if (nextStatus === 'in_progress') {
                    setResetPhoneError(null);
                  }
                }}
                onErrorMessage={(msg) => setResetPhoneError(msg)}
                onAuthUrl={async (userJsonUrl) => {
                  setResetPhoneEmailUrl(userJsonUrl);
                  setResetPhoneError(null);
                  toast('Mobile verified! Enter your new password below.', 'success');
                }}
              />
            </div>
          ) : (
            <form onSubmit={handleForgotMobileReset} className="space-y-3.5">
              <div className="p-3 rounded-[12px] bg-sage-light border border-sage text-sage-d text-xs font-semibold flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" /> Mobile verified via Phone.Email
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setResetPhoneEmailUrl(null);
                    setResetPeStatus('not_verified');
                    setResetPhoneError(null);
                  }}
                  className="text-walnut underline font-bold"
                >
                  Re-verify
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                  New Password *
                </label>
                <PasswordInput
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="Minimum 6 characters"
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                  Confirm New Password *
                </label>
                <PasswordInput
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  value={resetConfirmPassword}
                  onChange={(e) => setResetConfirmPassword(e.target.value)}
                />
              </div>

              {resetPhoneError && (
                <div
                  role="alert"
                  className="p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold flex items-start gap-2"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{resetPhoneError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="gc-btn-gold w-full py-3.5 text-sm inline-flex items-center justify-center gap-2"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{submitting ? 'Updating Password...' : 'Reset Password'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-parchment flex flex-col justify-center p-4 sm:p-6">
      <div className="max-w-md w-full mx-auto">
        <div className="gc-card p-6 sm:p-8 animate-fade-up">
          <div className="flex items-center justify-between mb-5">
            <Link
              to={`/?step=role&intent=${emailMode}`}
              className="w-9 h-9 rounded-md bg-gold-light text-walnut inline-flex items-center justify-center"
              aria-label="Back to role selection"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <span
              className={`text-[11px] font-bold px-3 py-1 rounded-full ${
                role === 'worker'
                  ? 'bg-sage-light text-sage-d border border-sage'
                  : 'bg-gold-light text-walnut border border-gold-medium'
              }`}
            >
              {role === 'worker' ? '🔧 Worker Partner Portal' : '🏠 Customer Portal'}
            </span>
          </div>

          <h1 className="font-display text-3xl text-walnut mb-1">
            {emailMode === 'register'
              ? role === 'worker'
                ? 'Join as Worker'
                : 'Create account'
              : 'Welcome back'}
          </h1>
          <p className="text-xs text-mid mb-6">
            {role === 'worker'
              ? 'Manage service requests, quotes & earnings'
              : 'Book trusted household services near you'}
          </p>

          {/* Phone OTP vs Email Auth tabs */}
          <div className="flex border-b border-border mb-5 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setAuthTab('phone');
                setFormError(null);
              }}
              className={`flex-1 pb-2.5 border-b-2 transition-colors ${
                authTab === 'phone' ? 'border-gold text-walnut' : 'border-transparent text-muted'
              }`}
            >
              📱 Phone OTP
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('email');
                setFormError(null);
              }}
              className={`flex-1 pb-2.5 border-b-2 transition-colors ${
                authTab === 'email' ? 'border-gold text-walnut' : 'border-transparent text-muted'
              }`}
            >
              ✉️ Email &amp; Password
            </button>
          </div>

          {authTab === 'phone' ? (
            !phoneEmail.loaded ? (
              <div className="p-4 rounded-lg border border-border bg-parchment text-xs text-mid flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Connecting to Phone.Email...
              </div>
            ) : !usePhoneEmail ? (
              <div className="p-4 rounded-lg border border-terra/30 bg-terra-light text-xs text-terra space-y-2">
                <div className="font-bold">Phone.Email verification is unavailable</div>
                <p>
                  Mobile OTP verification uses Phone.Email and requires{' '}
                  <code>VITE_PHONE_EMAIL_CLIENT_ID</code> to be configured in <code>.env</code>.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {emailMode === 'register' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                        Full Name *
                      </label>
                      <input
                        required
                        className="gc-input"
                        placeholder={role === 'worker' ? 'Rajesh Kumar' : 'Ravi Shankar'}
                        value={fullName}
                        onChange={(e) => {
                          setFormError(null);
                          setFullName(e.target.value);
                        }}
                      />
                    </div>
                    {role === 'worker' && (
                      <>
                        <div>
                          <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                            Primary Profession *
                          </label>
                          <select
                            className="gc-input"
                            value={serviceSlug}
                            onChange={(e) => setServiceSlug(e.target.value)}
                          >
                            {PROFESSION_OPTIONS.map((opt) => (
                              <option key={opt.slug} value={opt.slug}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        {serviceSlug === 'other' && (
                          <input
                            required
                            className="gc-input"
                            placeholder="Specify custom profession *"
                            value={customProfession}
                            onChange={(e) => {
                              setFormError(null);
                              setCustomProfession(e.target.value);
                            }}
                          />
                        )}
                        <input
                          className="gc-input"
                          placeholder="City / Area (e.g. Anna Nagar, Chennai)"
                          value={cityArea}
                          onChange={(e) => setCityArea(e.target.value)}
                        />
                      </>
                    )}
                  </>
                )}

                {peStatus === 'in_progress' && (
                  <div
                    role="status"
                    className="p-3 rounded-[12px] bg-gold-light border border-gold-medium text-walnut text-xs font-semibold flex items-center gap-2"
                  >
                    <Loader2 className="w-4 h-4 animate-spin text-gold shrink-0" />
                    <span>Verifying your mobile number with Phone.Email...</span>
                  </div>
                )}

                {formError && (
                  <div
                    role="alert"
                    className="p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold flex items-start gap-2"
                  >
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                <PhoneEmailButton
                  clientId={phoneEmail.clientId}
                  mode="login"
                  variant="button"
                  fullWidth
                  disabled={
                    googleLoading ||
                    (emailMode === 'register' &&
                      (!fullName.trim() ||
                        (role === 'worker' && serviceSlug === 'other' && !customProfession.trim())))
                  }
                  buttonLabel={
                    peStatus === 'failed'
                      ? 'Retry Mobile Verification'
                      : emailMode === 'register'
                      ? 'Verify Mobile & Create Account'
                      : 'Sign In with Mobile OTP'
                  }
                  buttonClassName="gc-btn-gold w-full py-3.5 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  onStatusChange={(nextStatus) => {
                    setPeStatus(nextStatus);
                    if (nextStatus === 'in_progress') {
                      setFormError(null);
                    }
                  }}
                  onErrorMessage={(msg) => setFormError(msg)}
                  onAuthUrl={async (userJsonUrl) => {
                    const workerFields =
                      role === 'worker' && emailMode === 'register'
                        ? {
                            city_area: cityArea.trim() || undefined,
                            primary_service_slug: serviceSlug,
                            custom_profession:
                              serviceSlug === 'other' ? customProfession.trim() : undefined,
                          }
                        : {};
                    const synced = await loginWithPhoneEmail({
                      role,
                      userJsonUrl,
                      fullName: emailMode === 'register' ? fullName.trim() : undefined,
                      ...workerFields,
                    });
                    toast(
                      synced.isNewUser
                        ? 'Mobile verified! Welcome to Go Coolie.'
                        : 'Welcome back to Go Coolie!',
                      'success'
                    );
                    navigateAfterVerifiedAuth(synced.user as CustomerProfile | WorkerProfile);
                  }}
                />

                {emailMode === 'register' &&
                  (!fullName.trim() ||
                    (role === 'worker' && serviceSlug === 'other' && !customProfession.trim())) && (
                    <p className="text-[11px] text-mid text-center">
                      Complete the required details above to verify your mobile number via Phone.Email.
                    </p>
                  )}

                <div className="text-center text-xs text-mid">
                  {emailMode === 'login' ? (
                    <>
                      New {role === 'worker' ? 'partner' : 'user'}?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode('register');
                          setFormError(null);
                          setPeStatus('not_verified');
                        }}
                        className="text-gold font-bold hover:underline"
                      >
                        Create an account
                      </button>
                    </>
                  ) : (
                    <>
                      Already registered?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode('login');
                          setFormError(null);
                          setPeStatus('not_verified');
                        }}
                        className="text-gold font-bold hover:underline"
                      >
                        Sign in
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          ) : (
            <form onSubmit={handleEmailSubmit} className="space-y-3.5">
              {emailMode === 'register' && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                    Full Name *
                  </label>
                  <input
                    required
                    className="gc-input"
                    placeholder={role === 'worker' ? 'Rajesh Kumar' : 'Ravi Shankar'}
                    value={fullName}
                    onChange={(e) => {
                      setFormError(null);
                      setFullName(e.target.value);
                    }}
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  className="gc-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => {
                    setFormError(null);
                    setEmail(e.target.value);
                  }}
                />
              </div>

              {emailMode === 'register' && role === 'worker' && (
                <>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                      Primary Profession *
                    </label>
                    <select
                      className="gc-input"
                      value={serviceSlug}
                      onChange={(e) => setServiceSlug(e.target.value)}
                    >
                      {PROFESSION_OPTIONS.map((opt) => (
                        <option key={opt.slug} value={opt.slug}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {serviceSlug === 'other' && (
                    <input
                      required
                      className="gc-input"
                      placeholder="Specify custom profession *"
                      value={customProfession}
                      onChange={(e) => {
                        setFormError(null);
                        setCustomProfession(e.target.value);
                      }}
                    />
                  )}
                  <input
                    className="gc-input"
                    placeholder="City / Area (e.g. Anna Nagar, Chennai)"
                    value={cityArea}
                    onChange={(e) => setCityArea(e.target.value)}
                  />
                </>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-mid">
                    Password *
                  </label>
                  {emailMode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setResetEmail(email.trim());
                        setForgotMode(true);
                      }}
                      className="text-[11px] font-bold text-gold hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <PasswordInput
                  required
                  minLength={6}
                  autoComplete={emailMode === 'login' ? 'current-password' : 'new-password'}
                  placeholder="Minimum 6 characters"
                  value={password}
                  onChange={(e) => {
                    setFormError(null);
                    setPassword(e.target.value);
                  }}
                />
              </div>

              {emailPeStatus === 'in_progress' && emailMode === 'register' && (
                <div
                  role="status"
                  className="p-3 rounded-[12px] bg-gold-light border border-gold-medium text-walnut text-xs font-semibold flex items-center gap-2"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-gold shrink-0" />
                  <span>Verifying mobile &amp; creating your account...</span>
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold flex items-start gap-2"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {emailMode === 'login' ? (
                <button
                  type="submit"
                  disabled={submitting || googleLoading}
                  className="gc-btn-gold w-full py-3.5 text-sm inline-flex items-center justify-center gap-2"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {submitting
                      ? 'Signing in...'
                      : `Sign In as ${role === 'worker' ? 'Worker' : 'Customer'}`}
                  </span>
                </button>
              ) : !usePhoneEmail ? (
                <div className="p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold">
                  Phone.Email client ID is required for mobile verification during signup.
                </div>
              ) : (
                <>
                  <PhoneEmailButton
                    clientId={phoneEmail.clientId}
                    mode="login"
                    variant="button"
                    fullWidth
                    disabled={
                      googleLoading ||
                      !fullName.trim() ||
                      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
                      password.length < 6 ||
                      (role === 'worker' && serviceSlug === 'other' && !customProfession.trim())
                    }
                    buttonLabel={
                      emailPeStatus === 'failed'
                        ? 'Retry Mobile Verification & Register'
                        : `Verify Mobile & Register ${role === 'worker' ? 'Worker' : 'Customer'}`
                    }
                    buttonClassName="gc-btn-gold w-full py-3.5 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60"
                    onStatusChange={(nextStatus) => {
                      setEmailPeStatus(nextStatus);
                      if (nextStatus === 'in_progress') {
                        setFormError(null);
                      }
                    }}
                    onErrorMessage={(msg) => setFormError(msg)}
                    onAuthUrl={async (userJsonUrl) => {
                      const workerFields =
                        role === 'worker'
                          ? {
                              city_area: cityArea.trim() || undefined,
                              primary_service_slug: serviceSlug,
                              custom_profession:
                                serviceSlug === 'other' ? customProfession.trim() : undefined,
                            }
                          : {};
                      const created = await registerWithPhoneEmail({
                        role,
                        userJsonUrl,
                        full_name: fullName.trim(),
                        email: email.trim(),
                        password,
                        ...workerFields,
                      });
                      toast('Mobile verified! Welcome to Go Coolie.', 'success');
                      navigateAfterVerifiedAuth(created.user as CustomerProfile | WorkerProfile);
                    }}
                  />
                  {(!fullName.trim() ||
                    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
                    password.length < 6 ||
                    (role === 'worker' && serviceSlug === 'other' && !customProfession.trim())) && (
                    <p className="text-[11px] text-mid text-center">
                      Fill in your name, email, and password (6+ chars) to verify your mobile via Phone.Email.
                    </p>
                  )}
                </>
              )}

              <div className="text-center text-xs text-mid">
                {emailMode === 'login' ? (
                  <>
                    New {role === 'worker' ? 'partner' : 'user'}?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('register');
                        setFormError(null);
                        setEmailPeStatus('not_verified');
                      }}
                      className="text-gold font-bold hover:underline"
                    >
                      Create an account
                    </button>
                  </>
                ) : (
                  <>
                    Already registered?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('login');
                        setFormError(null);
                        setEmailPeStatus('not_verified');
                      }}
                      className="text-gold font-bold hover:underline"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </form>
          )}

          <div className="flex items-center gap-3 my-5 text-xs text-muted">
            <span className="flex-1 h-px bg-border" />
            <span>or continue with</span>
            <span className="flex-1 h-px bg-border" />
          </div>

          {oauthError && (
            <div
              role="alert"
              className="mb-3 p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold flex items-start gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{oauthError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={googleLoading || submitting}
            onClick={handleGoogle}
            className="w-full py-3 rounded-[16px] border border-border bg-white hover:border-gold active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed text-sm font-bold text-charcoal flex items-center justify-center gap-2.5 transition-all"
          >
            {googleLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-gold" />
            ) : (
              <span className="text-base font-black text-[#4285F4]">G</span>
            )}
            <span>{googleLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
          </button>
          {!isSupabaseConfigured && (
            <p className="text-[11px] text-muted text-center mt-2">
              Google OAuth activates once Supabase credentials are added to <code>.env</code>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
