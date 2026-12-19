import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { PhoneEmailButton, type PhoneEmailStatus } from '../components/PhoneEmailButton';
import type { CustomerProfile, WorkerProfile } from '../types';

export const VerifyMobilePage: React.FC = () => {
  const { session, phoneEmail, logout } = useAuth();
  const navigate = useNavigate();

  const user = session?.user as CustomerProfile | WorkerProfile | undefined;
  const role = session?.role;

  const [fullName, setFullName] = useState(() => user?.full_name || '');
  const [peStatus, setPeStatus] = useState<PhoneEmailStatus>('not_verified');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!session) {
    return <Navigate to="/" replace />;
  }
  if (role === 'admin') {
    return <Navigate to="/admin/dashboard" replace />;
  }

  const alreadyVerified = Boolean(user?.mobile_verified && user?.phone);
  if (alreadyVerified) {
    if (role === 'worker') {
      const worker = user as WorkerProfile;
      return (
        <Navigate
          to={worker.city_area?.trim() ? '/worker/dashboard' : '/worker/onboarding'}
          replace
        />
      );
    }
    return <Navigate to="/customer/home" replace />;
  }

  const usePhoneEmail = Boolean(phoneEmail.enabled && phoneEmail.clientId);

  return (
    <div className="min-h-screen bg-gradient-to-br from-cream via-parchment to-[#EDE4D5] flex flex-col justify-center p-4 sm:p-6">
      <div className="max-w-md w-full mx-auto space-y-4">
        <div className="gc-card p-6 sm:p-8 animate-fade-up space-y-5">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-[11px] font-bold px-3 py-1 rounded-full ${
                role === 'worker'
                  ? 'bg-sage-light text-sage-d border border-sage'
                  : 'bg-gold-light text-walnut border border-gold-medium'
              }`}
            >
              {role === 'worker' ? '🔧 Worker Verification' : '🏠 Customer Verification'}
            </span>
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
              className="inline-flex items-center gap-1 text-xs font-bold text-terra hover:underline"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          </div>

          <div className="space-y-1.5">
            <h1 className="font-display text-2xl text-walnut">Verify your mobile number</h1>
            <p className="text-xs text-mid leading-relaxed">
              For safety and trusted service bookings, all{' '}
              {role === 'worker' ? 'worker partner' : 'customer'} accounts verify a mobile number
              via Phone.Email OTP before using the app.
            </p>
          </div>

          {!phoneEmail.loaded ? (
            <div className="p-4 rounded-lg border border-border bg-parchment text-xs text-mid flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Connecting to Phone.Email...
            </div>
          ) : !usePhoneEmail ? (
            <div className="p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Phone.Email mobile verification is not configured on this server yet. Set{' '}
                <code>VITE_PHONE_EMAIL_CLIENT_ID</code> in <code>.env</code>.
              </span>
            </div>
          ) : (
            <div className="space-y-4">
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
                    setErrorMsg(null);
                    setFullName(e.target.value);
                  }}
                />
              </div>

              {peStatus === 'in_progress' && (
                <div
                  role="status"
                  className="p-3 rounded-[12px] bg-gold-light border border-gold-medium text-walnut text-xs font-semibold flex items-center gap-2"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-gold shrink-0" />
                  <span>Confirming verified mobile number with Go Coolie...</span>
                </div>
              )}

              {successMsg && (
                <div
                  role="status"
                  className="p-3 rounded-[12px] bg-sage-light border border-sage text-sage-d text-xs font-semibold flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 rounded-[12px] bg-terra-light border border-terra/30 text-terra text-xs font-semibold flex items-start gap-2"
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <PhoneEmailButton
                clientId={phoneEmail.clientId}
                mode="verify"
                variant="button"
                fullWidth
                fullName={fullName.trim()}
                disabled={!fullName.trim()}
                buttonLabel={peStatus === 'failed' ? 'Retry Verification' : 'Verify Mobile with OTP'}
                buttonClassName="gc-btn-gold w-full py-3.5 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60"
                onStatusChange={(nextStatus) => {
                  setPeStatus(nextStatus);
                  if (nextStatus === 'in_progress') {
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }
                }}
                onErrorMessage={(msg) => setErrorMsg(msg)}
                onVerified={(updatedUser) => {
                  setSuccessMsg('Mobile number verified and profile saved!');
                  if (role === 'worker') {
                    const w = updatedUser as WorkerProfile;
                    navigate(w.city_area?.trim() ? '/worker/dashboard' : '/worker/onboarding', {
                      replace: true,
                    });
                  } else {
                    navigate('/customer/home', { replace: true });
                  }
                }}
              />

              {!fullName.trim() && (
                <p className="text-[11px] text-mid text-center">
                  Enter your full name above to enable mobile verification.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
