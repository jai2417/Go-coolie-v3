import React, { useState } from 'react';
import { CheckCircle2, Edit2, Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { normalizeIndianPhoneDigits } from '../lib/phone';
import { PhoneEmailButton, type PhoneEmailStatus } from './PhoneEmailButton';
import type { CustomerProfile, WorkerProfile } from '../types';

interface MobileOtpVerifierProps {
  phone: string;
  onPhoneChange: (val: string) => void;
  verifiedCountryCode?: string | null;
  verifiedPhone?: string | null;
  isVerified?: boolean;
  highlightError?: boolean;
  onVerified: (user: CustomerProfile | WorkerProfile) => void;
}

export const MobileOtpVerifier: React.FC<MobileOtpVerifierProps> = ({
  phone,
  onPhoneChange,
  verifiedCountryCode,
  verifiedPhone,
  isVerified,
  highlightError,
  onVerified,
}) => {
  const { phoneEmail } = useAuth();
  const [peStatus, setPeStatus] = useState<PhoneEmailStatus>('not_verified');
  const [justVerified, setJustVerified] = useState(false);
  const [editingNumber, setEditingNumber] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cleanPhone = normalizeIndianPhoneDigits(phone);
  const cleanVerifiedPhone = normalizeIndianPhoneDigits(verifiedPhone || '');
  const usePhoneEmail = Boolean(phoneEmail.enabled && phoneEmail.clientId);
  const currentlyVerified = Boolean(
    !editingNumber && isVerified && cleanVerifiedPhone && cleanPhone === cleanVerifiedPhone
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-[11px] font-bold uppercase text-mid">
          Mobile Number * (10 digits)
        </label>
        {currentlyVerified ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-sage-light text-sage-d border border-sage">
            <CheckCircle2 className="w-3 h-3" /> Mobile Verified
          </span>
        ) : peStatus === 'in_progress' ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-gold-light text-walnut border border-gold-medium">
            <Loader2 className="w-3 h-3 animate-spin text-gold" /> Verifying...
          </span>
        ) : peStatus === 'failed' ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-terra-light text-terra border border-terra/40">
            <ShieldAlert className="w-3 h-3" /> Verification Failed
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-gold-light text-walnut border border-gold-medium">
            <ShieldAlert className="w-3 h-3" /> Verification Required
          </span>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex flex-1 gap-2">
          <div className="px-3 py-3 rounded-[12px] border-[1.5px] border-border bg-white text-xs font-bold text-charcoal shrink-0 flex items-center">
            🇮🇳 {verifiedCountryCode || '+91'}
          </div>
          <input
            type="tel"
            inputMode="numeric"
            maxLength={10}
            readOnly
            className={`gc-input bg-parchment/70 cursor-not-allowed ${
              highlightError && !currentlyVerified ? 'border-terra' : ''
            }`}
            placeholder="Verify via Phone.Email"
            value={currentlyVerified ? cleanPhone : ''}
          />
        </div>

        {currentlyVerified ? (
          <button
            type="button"
            onClick={() => {
              setEditingNumber(true);
              setJustVerified(false);
              setPeStatus('not_verified');
              setErrorMsg(null);
            }}
            className="px-4 py-3 rounded-[12px] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 bg-sage-light text-sage-d border border-sage hover:border-walnut transition-all"
          >
            <Edit2 className="w-3.5 h-3.5" />
            <span>Change Number</span>
          </button>
        ) : usePhoneEmail ? (
          <PhoneEmailButton
            clientId={phoneEmail.clientId}
            mode="verify"
            variant="button"
            buttonLabel={peStatus === 'failed' ? 'Retry Verification' : 'Verify Mobile'}
            buttonClassName="gc-btn-gold px-4 py-3 rounded-[12px] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-all disabled:opacity-60"
            isVerified={false}
            onStatusChange={(nextStatus) => {
              setPeStatus(nextStatus);
              if (nextStatus === 'in_progress') {
                setJustVerified(false);
              }
            }}
            onErrorMessage={(msg) => setErrorMsg(msg)}
            onVerified={(updatedUser) => {
              setEditingNumber(false);
              setJustVerified(true);
              setErrorMsg(null);
              if (updatedUser.phone) {
                onPhoneChange(updatedUser.phone);
              }
              onVerified(updatedUser);
            }}
          />
        ) : null}
      </div>

      {usePhoneEmail && peStatus === 'in_progress' && (
        <div role="status" className="flex items-center gap-2 text-xs text-walnut font-medium">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-gold" />
          <span>Confirming verified mobile number with Go Coolie...</span>
        </div>
      )}

      {justVerified && currentlyVerified && (
        <div
          role="status"
          className="p-2.5 rounded-md bg-sage-light border border-sage text-sage-d text-xs font-semibold flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Mobile number verified and saved to your profile!</span>
        </div>
      )}

      {currentlyVerified ? (
        <p className="text-[11px] text-sage-d font-medium">
          Verified mobile ({verifiedCountryCode || '+91'} {verifiedPhone}). Click Change Number to
          update and re-verify via Phone.Email.
        </p>
      ) : (
        <p className="text-[11px] text-mid">
          {!usePhoneEmail && phoneEmail.loaded
            ? 'Phone.Email verification is not configured on this server yet (set VITE_PHONE_EMAIL_CLIENT_ID in .env).'
            : 'Click Verify Mobile to confirm your number via Phone.Email OTP.'}
        </p>
      )}

      {editingNumber && verifiedPhone && (
        <button
          type="button"
          onClick={() => {
            setEditingNumber(false);
            setPeStatus('not_verified');
            setErrorMsg(null);
            onPhoneChange(verifiedPhone);
          }}
          className="text-[11px] font-bold text-mid hover:underline"
        >
          Cancel number change
        </button>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-2.5 rounded-md bg-terra-light border border-terra/30 text-terra text-xs font-medium"
        >
          {errorMsg}
        </div>
      )}
    </div>
  );
};
