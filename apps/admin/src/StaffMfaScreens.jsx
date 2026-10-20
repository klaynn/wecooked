import { useState } from 'react';
import { AlertCircle, Check, ShieldAlert, ShieldCheck } from 'lucide-react';
import { SupportingAuthFrame } from './StaffPortalScreens.jsx';
import {
  formatSetupKey,
  mfaEnrollmentMessage,
  normalizeMfaCode,
  validateMfaCode,
} from './staffMfa.js';

// Two-factor enrollment with an authenticator app. The setup key exists only in
// this component's memory; it is never stored, logged or put in a URL.
export function MfaEnrollmentPanel({ onStart, onConfirm }) {
  const [step, setStep] = useState('idle'); // idle | starting | confirm | confirming
  const [enrollment, setEnrollment] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  async function start() {
    if (step !== 'idle') return;
    setError(''); setStep('starting');
    try {
      setEnrollment(await onStart());
      setStep('confirm');
    } catch (requestError) {
      setError(mfaEnrollmentMessage(requestError, "Two-factor setup isn't available right now. If you just tried, wait 5 minutes and try again."));
      setStep('idle');
    }
  }

  function cancel() {
    if (step === 'confirming') return;
    setEnrollment(null); setCode(''); setError(''); setStep('idle');
  }

  async function confirm(event) {
    event.preventDefault();
    if (step !== 'confirm' || !enrollment) return;
    const problems = validateMfaCode(code);
    if (problems.length) { setError(problems[0]); return; }
    const submitted = normalizeMfaCode(code);
    setError(''); setCode(''); setStep('confirming');
    try {
      // On success the session ends and the app shows the one-time recovery codes.
      await onConfirm({ enrollmentId: enrollment.enrollmentId, code: submitted });
    } catch (requestError) {
      if (requestError?.code === 'MFA_CHALLENGE_EXPIRED' || requestError?.code === 'MFA_TOKEN_CONSUMED') {
        setEnrollment(null); setStep('idle');
      } else {
        setStep('confirm');
      }
      setError(mfaEnrollmentMessage(requestError));
    }
  }

  return (
    <div className="wc-mfa-panel">
      {(step === 'idle' || step === 'starting') && (
        <>
          <p className="wc-support-auth__prompt">
            Two-factor sign-in asks for a 6-digit code from an authenticator app (such as Google Authenticator,
            Microsoft Authenticator or 1Password) each time you sign in.
          </p>
          {error && <div className="wc-auth-error" role="alert"><AlertCircle size={14} /> {error}</div>}
          <button type="button" className="wc-btn-primary wc-auth-submit" onClick={start} disabled={step === 'starting'}>
            {step === 'starting' ? 'Starting…' : 'Set up two-factor'}
          </button>
        </>
      )}

      {(step === 'confirm' || step === 'confirming') && enrollment && (
        <form onSubmit={confirm} noValidate>
          <ol className="wc-mfa-steps">
            <li>In your authenticator app, add a new account and choose <strong>enter a setup key</strong>.</li>
            <li>
              Type this key:
              <code className="wc-mfa-key" aria-label="Setup key">{formatSetupKey(enrollment.setupKey)}</code>
            </li>
            <li>Enter the 6-digit code the app shows to finish.</li>
          </ol>
          <div className="wc-auth-field">
            <label htmlFor="mfa-enroll-code">6-digit code</label>
            <input
              id="mfa-enroll-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/[^0-9 ]/g, ''))}
              disabled={step === 'confirming'}
              aria-invalid={Boolean(error)}
            />
          </div>
          {error && <div className="wc-auth-error" role="alert"><AlertCircle size={14} /> {error}</div>}
          <button type="submit" className="wc-btn-primary wc-auth-submit" disabled={step === 'confirming'}>
            {step === 'confirming' ? 'Verifying…' : 'Turn on two-factor'}
          </button>
          <button type="button" className="wc-btn-secondary wc-auth-submit" onClick={cancel} disabled={step === 'confirming'}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}

// Shown instead of the portal when STAFF_MFA_REQUIRED is on and this staff
// account has no factor yet. The account can still sign out.
export function MfaRequiredScreen({ user, mfa, onStart, onConfirm, onSignOut }) {
  return (
    <SupportingAuthFrame
      icon={<ShieldAlert size={20} />}
      eyebrow="Security requirement"
      title="Set up two-factor sign-in"
      subtitle={<>Staff accounts must use two-factor sign-in. <strong>{user?.email}</strong> needs to set it up before using the Staff Portal.</>}
    >
      {mfa?.enrollmentAvailable
        ? <MfaEnrollmentPanel onStart={onStart} onConfirm={onConfirm} />
        : <div className="wc-support-auth__notice" role="status">Two-factor setup is not available yet. Ask an administrator to enable it, then sign in again.</div>}
      <div className="wc-auth-switch"><button type="button" onClick={onSignOut}>Sign Out</button></div>
    </SupportingAuthFrame>
  );
}

// Shown once after a factor is turned on. The session has ended; the codes are the
// only way in if the authenticator device is lost, so they must be saved now.
export function MfaRecoveryCodesScreen({ codes, onDone }) {
  const [saved, setSaved] = useState(false);
  return (
    <SupportingAuthFrame
      icon={<ShieldCheck size={20} />}
      eyebrow="Two-factor is on"
      title="Save your recovery codes"
      subtitle="Each code works once if you lose access to your authenticator app. They are shown only now."
    >
      <ul className="wc-mfa-codes" aria-label="Recovery codes">
        {codes.map((value) => <li key={value}><code>{value}</code></li>)}
      </ul>
      <label className="wc-apply-form__check">
        <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
        <span>I have saved these recovery codes somewhere safe.</span>
      </label>
      <button type="button" className="wc-btn-primary wc-auth-submit" onClick={onDone} disabled={!saved}>
        <Check size={15} /> Continue to sign in
      </button>
    </SupportingAuthFrame>
  );
}

// Section inside Settings: voluntary enrollment (for example the admin enrolling
// before the requirement is switched on).
export function MfaSettingsSection({ mfa, onStart, onConfirm }) {
  if (!mfa) return null;
  return (
    <section className="wc-mfa-settings" aria-labelledby="settings-mfa-title">
      <h3 id="settings-mfa-title">Two-factor sign-in</h3>
      {mfa.enabled
        ? <p className="wc-mfa-status"><ShieldCheck size={15} /> On. You&rsquo;ll be asked for a code each time you sign in.</p>
        : mfa.enrollmentAvailable
          ? <MfaEnrollmentPanel onStart={onStart} onConfirm={onConfirm} />
          : <p className="wc-mfa-status">Not available yet. An administrator needs to enable two-factor setup.</p>}
    </section>
  );
}
