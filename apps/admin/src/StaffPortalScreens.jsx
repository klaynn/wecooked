import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle, ArrowRight, Check, CheckCircle2, Clock, Eye, EyeOff,
  Leaf, Lock, Mail, ShieldAlert, User, XCircle,
} from 'lucide-react';
import {
  EMAIL_MAX_CHARS,
  MODERATOR_STATEMENT_MAX_CHARS,
  MODERATOR_STATEMENT_MAX_PARAGRAPHS,
  normalizeModeratorStatement,
} from '@wecooked/contracts';
import {
  hasStaffAuthErrors,
  loginPayload,
  MODERATOR_GUIDELINES,
  validateApplicationDetails,
  passwordRequirementState,
  registrationPayload,
  STAFF_PASSWORD_UI_MESSAGES,
  staffPasswordFieldErrors,
  validateStaffLogin,
  validateStaffRegistration,
} from './staffContracts.js';
import { staffErrorMessage, staffFieldErrors } from './staffErrorMessage.js';
import { cancelMfaChallenge, getPendingMfaChallenge } from './backendAuth.js';
import staffSignInHero from './assets/auth/staff-sign-in-adobo.jpg';

export function FieldErrors({ id, messages = [] }) {
  if (!messages.length) return null;
  return (
    <ul id={id} className="wc-auth-field-errors" role="alert">
      {messages.map((message) => <li key={message}>{message}</li>)}
    </ul>
  );
}

export function PasswordRequirements({ password, revealErrors = false }) {
  const state = passwordRequirementState(password);
  const metCount = state.requirements.filter(({ met }) => met).length;
  return (
    <div id="staff-password-requirements" className="wc-pw-requirements">
      <div className="wc-pw-title">Password requirements</div>
      <ul className="wc-pw-checklist">
        {state.requirements.map(({ message, label, met }) => (
          <li
            key={message}
            className={met ? 'ok' : revealErrors ? 'error' : 'neutral'}
            aria-label={`${met ? 'Met' : revealErrors ? 'Not met' : 'Pending'}: ${label}`}
          >
            {met ? <Check size={13} /> : revealErrors ? <XCircle size={13} /> : <span className="wc-pw-dot" />}{label}
          </li>
        ))}
      </ul>
      {state.hasUnsupportedCharacters && (
        <p className="wc-pw-context-error" role="status">{STAFF_PASSWORD_UI_MESSAGES.UNSUPPORTED}</p>
      )}
      {state.isTooLong && (
        <p className="wc-pw-context-error" role="status">{STAFF_PASSWORD_UI_MESSAGES.MAX_BYTES}</p>
      )}
      <span className="wc-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {state.meetsRequirements
          ? 'All password requirements met.'
          : state.hasUnsupportedCharacters || state.isTooLong
            ? 'Password needs changes before it can be submitted.'
            : `${metCount} of ${state.requirements.length} password requirements met.`}
      </span>
      {state.meetsRequirements && (
        <div className="wc-pw-complete">Meets password requirements</div>
      )}
    </div>
  );
}

export function SupportingAuthFrame({ icon, eyebrow, title, subtitle, children }) {
  return (
    <main className="wc-support-auth">
      <header className="wc-support-auth__brand" aria-label="WeCooked Staff Portal">
        <span className="wc-staff-auth__brand-mark" aria-hidden="true"><Leaf size={18} strokeWidth={2.25} /></span>
        <span className="wc-staff-auth__wordmark">WeCooked</span>
        <span className="wc-staff-auth__designation">Staff Portal</span>
      </header>

      <section className="wc-support-auth__panel" aria-labelledby="supporting-auth-title">
        <div className="wc-support-auth__status-icon" aria-hidden="true">{icon}</div>
        {eyebrow && <p className="wc-support-auth__eyebrow">{eyebrow}</p>}
        <h1 id="supporting-auth-title">{title}</h1>
        {subtitle && <div className="wc-support-auth__sub">{subtitle}</div>}
        <div className="wc-support-auth__content">{children}</div>
      </section>

      <aside className="wc-support-auth__context" aria-label="Staff Portal context">
        <p className="wc-support-auth__context-kicker">Thoughtful tools for trusted teams</p>
        <p className="wc-support-auth__context-title">Good food, thoughtfully managed.</p>
        <p>Help keep the WeCooked catalog useful, reliable, and welcoming.</p>
      </aside>
    </main>
  );
}

const RING_TEXT = 'WECOOKED · STAFF · RECIPES · INGREDIENTS · SWAPS · MODERATION · ';

function StaffSignInFrame({ children }) {
  const today = new Date();
  const month = today.toLocaleString('en-US', { month: 'short' }).toUpperCase();
  return (
    <main className="wc-ticket-auth">
      <header className="wc-ticket-auth__bar" aria-label="WeCooked Staff Portal">
        <span className="wc-ticket-auth__brand">
          <img src="/brand/wecooked-pan-icon.png" alt="" width="28" height="28" />
          <span>WeCooked</span>
        </span>
        <span className="wc-ticket-auth__open">Kitchen open · {month} {today.getDate()}</span>
      </header>

      <section className="wc-ticket-auth__intro" aria-labelledby="staff-auth-hero-title">
        <h1 id="staff-auth-hero-title" className="wc-ticket-auth__headline">
          <span>Behind</span>
          <span className="wc-ticket-auth__headline-accent">the pass.</span>
        </h1>
        <p className="wc-ticket-auth__lede">
          The staff side of WeCooked, where recipes, ingredients and swaps get checked before they reach every home kitchen.
        </p>
      </section>

      <figure className="wc-ticket-auth__plate">
        <svg className="wc-ticket-auth__ring" viewBox="0 0 400 400" aria-hidden="true">
          <defs><path id="wc-ticket-ring-path" d="M200,200 m-182,0 a182,182 0 1,1 364,0 a182,182 0 1,1 -364,0" /></defs>
          <text><textPath href="#wc-ticket-ring-path" startOffset="0">{RING_TEXT}</textPath></text>
        </svg>
        <div className="wc-ticket-auth__dish">
          <img
            src={staffSignInHero}
            alt="Chicken adobo with rice and egg in a ceramic bowl"
            width="1536"
            height="1024"
            decoding="async"
            fetchpriority="high"
          />
        </div>
        <figcaption className="wc-ticket-auth__tag"><small>Today’s plate</small><strong>Chicken Adobo</strong></figcaption>
      </figure>

      <section className="wc-ticket-auth__access" aria-labelledby="staff-sign-in-title">
        <div className="wc-ticket-auth__rail" aria-hidden="true"><span /></div>
        <div className="wc-ticket-auth__ticket">
          <div className="wc-ticket-auth__meta"><span>Staff ticket</span><span>{month} {today.getDate()}</span></div>
          <h2 id="staff-sign-in-title">Sign in</h2>
          <p className="wc-ticket-auth__support">Use your WeCooked account to start your shift.</p>
          {children}
        </div>
        <p className="wc-ticket-auth__note"><Lock size={13} aria-hidden="true" /> Staff only. Sign-ins are recorded in the audit log.</p>
      </section>
    </main>
  );
}

function ModeratorApplicationFrame({ children }) {
  return (
    <main className="wc-moderator-apply">
      <header className="wc-moderator-apply__brand" aria-label="WeCooked Staff Portal">
        <span className="wc-staff-auth__brand-mark" aria-hidden="true"><Leaf size={18} strokeWidth={2.25} /></span>
        <span className="wc-staff-auth__wordmark">WeCooked</span>
        <span className="wc-staff-auth__designation">Staff Portal</span>
      </header>

      <section className="wc-moderator-apply__form-region" aria-labelledby="moderator-application-form-title">
        <div className="wc-moderator-apply__form-surface">
          <p className="wc-moderator-apply__form-kicker">Moderator application</p>
          <h1 id="moderator-application-form-title">Apply as Moderator</h1>
          <p className="wc-moderator-apply__form-support">
            Applications are reviewed before Staff access is granted.
          </p>
          {children}
        </div>
      </section>
    </main>
  );
}

export function StaffPortalAuthScreen({ onSignIn, onVerifyMfa, onRegisterAndApply, onForgotPassword, notice = '', initialMode = 'signin' }) {
  const [mode, setMode] = useState(initialMode);
  const [challenge, setChallenge] = useState(false);
  const [mfaFactor, setMfaFactor] = useState('totp');
  const [mfaCode, setMfaCode] = useState('');
  const mfaTitleRef = useRef(null);
  // The sign-in form unmounts when the challenge opens; move focus to the new step.
  useEffect(() => { if (challenge) mfaTitleRef.current?.focus(); }, [challenge]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resetStatus, setResetStatus] = useState('');
  const [resetting, setResetting] = useState(false);
  const applying = mode === 'apply';
  const forgot = mode === 'forgot';

  function updateField(field, value, setter) {
    setter(value);
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function switchMode(next) {
    setMode(next);
    setFieldErrors({});
    setError('');
    setResetStatus('');
    setPassword('');
    setPasswordTouched(false);
  }

  async function submit(event) {
    event.preventDefault();
    if (applying) setPasswordTouched(true);
    const values = { name, email, password };
    const validationErrors = applying
      ? validateStaffRegistration(values)
      : validateStaffLogin(values);

    setFieldErrors(validationErrors);
    setError('');
    if (hasStaffAuthErrors(validationErrors)) return;

    setSubmitting(true);
    try {
      if (applying) {
        const outcome = await onRegisterAndApply(registrationPayload(values));
        if (outcome?.registered === true) switchMode('signin');
      } else {
        const outcome = await onSignIn(loginPayload(values));
        if (outcome?.mfaRequired === true) {
          setPassword('');
          setShowPassword(false);
          setMfaCode('');
          setMfaFactor('totp');
          setChallenge(true);
        }
      }
    } catch (requestError) {
      const apiFieldErrors = staffFieldErrors(
        requestError,
        applying ? ['name', 'email', 'password'] : ['email', 'password'],
      );
      setFieldErrors(apiFieldErrors);
      if (!hasStaffAuthErrors(apiFieldErrors)) {
        setError(staffErrorMessage(requestError, 'Unable to continue. Check your details and try again.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function forgotPassword(event) {
    event.preventDefault();
    if (!email.trim()) {
      setResetStatus('Enter your email above first.');
      return;
    }
    setResetting(true);
    setResetStatus('');
    try {
      await onForgotPassword(email.trim());
      setResetStatus('If an eligible WeCooked account exists for that email, password reset instructions have been sent.');
    } catch {
      setResetStatus('Password reset is temporarily unavailable. Please try again.');
    } finally {
      setResetting(false);
    }
  }

  function leaveChallenge(message = '') {
    cancelMfaChallenge();
    setChallenge(false);
    setMfaCode('');
    setError(message);
  }

  async function submitChallenge(event) {
    event.preventDefault();
    if (submitting) return;
    const code = mfaCode.replace(/s+/g, mfaFactor === 'totp' ? '' : ' ').trim();
    if (!code) {
      setError(mfaFactor === 'totp' ? 'Enter the 6-digit code from your authenticator app.' : 'Enter one of your recovery codes.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onVerifyMfa({ factor: mfaFactor, code });
    } catch (requestError) {
      setMfaCode('');
      const stillPending = getPendingMfaChallenge();
      if (requestError?.code === 'MFA_RATE_LIMITED') {
        setError('Too many attempts. Wait 15 minutes, then sign in again.');
        return;
      }
      if (!stillPending || stillPending.exhausted) {
        leaveChallenge(staffErrorMessage(requestError, 'Sign in again to continue.'));
      } else {
        setError(staffErrorMessage(requestError, 'That code was not accepted. Try again.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (challenge) {
    const recovery = mfaFactor === 'recovery';
    return (
      <StaffSignInFrame>
        <form className="wc-ticket-form" onSubmit={submitChallenge} noValidate aria-busy={submitting}>
          <h2 className="wc-auth-mfa-title" id="staff-mfa-title" tabIndex={-1} ref={mfaTitleRef}>Two-step verification</h2>
          <p id="staff-mfa-help">
            {recovery
              ? 'Enter one of your one-time recovery codes. Each code works once.'
              : 'Enter the 6-digit code from your authenticator app to finish signing in.'}
          </p>
          <div className="wc-ticket-field">
            <label htmlFor="staff-mfa-code">{recovery ? 'Recovery code' : 'Authentication code'} <span aria-hidden="true">*</span></label>
            <div className="wc-ticket-field__wrap">
              <input
                id="staff-mfa-code"
                type={recovery ? 'password' : 'text'}
                inputMode={recovery ? 'text' : 'numeric'}
                autoComplete={recovery ? 'off' : 'one-time-code'}
                autoCapitalize="none"
                spellCheck={false}
                maxLength={64}
                value={mfaCode}
                onChange={(changeEvent) => setMfaCode(changeEvent.target.value)}
                aria-describedby={error ? 'staff-mfa-help staff-mfa-error' : 'staff-mfa-help'}
                aria-invalid={Boolean(error)}
                required
              />
            </div>
          </div>
          {error && <div id="staff-mfa-error" className="wc-auth-error" role="alert"><AlertCircle size={14} /> {error}</div>}
          <button type="submit" className="wc-ticket-submit" disabled={submitting}>
            {submitting ? 'Verifying…' : 'Verify'} <ArrowRight size={15} />
          </button>
        </form>
        <div className="wc-ticket-switch">
          <button type="button" onClick={() => { setMfaFactor(recovery ? 'totp' : 'recovery'); setMfaCode(''); setError(''); }}>
            {recovery ? 'Use authenticator code' : 'Use a recovery code'}
          </button>
          {' · '}
          <button type="button" onClick={() => leaveChallenge()}>Cancel sign-in</button>
        </div>
      </StaffSignInFrame>
    );
  }

  if (forgot) {
    return (
      <SupportingAuthFrame
        icon={<Mail size={20} />}
        eyebrow="Account recovery"
        title="Forgot your password?"
        subtitle="Enter the email used for your WeCooked account. We’ll send reset instructions when the account is eligible."
      >
        <form onSubmit={forgotPassword} noValidate aria-busy={resetting}>
          <div className="wc-auth-field">
            <label htmlFor="staff-forgot-email">Email <span aria-hidden="true">*</span></label>
            <div className="wc-auth-input-wrap">
              <Mail size={15} />
              <input
                id="staff-forgot-email"
                type="email"
                value={email}
                onChange={(changeEvent) => setEmail(changeEvent.target.value)}
                autoComplete="username"
                maxLength={EMAIL_MAX_CHARS}
                required
              />
            </div>
          </div>
          {resetStatus && <div className="wc-support-auth__notice" role="status">{resetStatus}</div>}
          <button type="submit" className="wc-btn-primary wc-auth-submit" disabled={resetting}>
            {resetting ? 'Sending…' : 'Send Reset Instructions'} <ArrowRight size={15} />
          </button>
        </form>
        <div className="wc-auth-switch">
          <button type="button" onClick={() => switchMode('signin')}>Back to Sign In</button>
        </div>
      </SupportingAuthFrame>
    );
  }

  const formContent = (
    <>
      {notice && <div className="wc-settings-success" role="status">{notice}</div>}
      <form className={applying ? 'wc-apply-form' : undefined} onSubmit={submit} noValidate aria-busy={submitting}>
        {applying && (
          <div className="wc-auth-field wc-apply-form__name">
            <label htmlFor="staff-apply-name">Name <span aria-hidden="true">*</span></label>
            <div className="wc-auth-input-wrap">
              <User size={15} />
              <input
                id="staff-apply-name"
                value={name}
                onChange={(e) => updateField('name', e.target.value, setName)}
                autoComplete="name"
                required
                aria-invalid={Boolean(fieldErrors.name?.length)}
                aria-describedby={fieldErrors.name?.length ? 'staff-name-error' : undefined}
              />
            </div>
            <FieldErrors id="staff-name-error" messages={fieldErrors.name} />
          </div>
        )}
        <div className={`wc-auth-field${applying ? ' wc-apply-form__email' : ''}`}>
          <label htmlFor="staff-auth-email">Email <span aria-hidden="true">*</span></label>
          <div className="wc-auth-input-wrap">
            <Mail size={15} />
            <input
              id="staff-auth-email"
              type="email"
              value={email}
              onChange={(e) => updateField('email', e.target.value, setEmail)}
              autoComplete="username"
              maxLength={EMAIL_MAX_CHARS}
              required
              aria-invalid={Boolean(fieldErrors.email?.length)}
              aria-describedby={fieldErrors.email?.length ? 'staff-email-error' : undefined}
            />
          </div>
          <FieldErrors id="staff-email-error" messages={fieldErrors.email} />
        </div>
        <div className={`wc-auth-field${applying ? ' wc-apply-form__password' : ''}`}>
          <label htmlFor="staff-auth-password">Password <span aria-hidden="true">*</span></label>
          <div className="wc-auth-input-wrap">
            <Lock size={15} />
            <input
              id="staff-auth-password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => updateField('password', e.target.value, setPassword)}
              onBlur={() => applying && setPasswordTouched(true)}
              autoComplete={applying ? 'new-password' : 'current-password'}
              required
              aria-invalid={Boolean(fieldErrors.password?.length)}
              aria-describedby={[
                fieldErrors.password?.length ? 'staff-password-error' : '',
                applying ? 'staff-password-requirements' : '',
              ].filter(Boolean).join(' ') || undefined}
            />
            <button type="button" className="wc-auth-eye" onClick={() => setShowPassword((shown) => !shown)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>
              {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <FieldErrors
            id="staff-password-error"
            messages={applying ? staffPasswordFieldErrors(fieldErrors.password) : fieldErrors.password}
          />
        </div>

        {applying && <PasswordRequirements password={password} revealErrors={passwordTouched} />}

        {!applying && (
          <div className="wc-auth-switch wc-auth-forgot">
            <button type="button" onClick={() => switchMode('forgot')}>Forgot password?</button>
          </div>
        )}
        {error && <div className="wc-auth-error" role="alert"><AlertCircle size={14} /> {error}</div>}
        <button type="submit" className="wc-btn-primary wc-auth-submit" disabled={submitting}>
          {submitting ? 'Please wait…' : applying ? 'Create account and apply' : 'Sign In'} <ArrowRight size={15} />
        </button>
      </form>
      <div className="wc-auth-switch">
        {applying ? (
          <>Already have an account? <button type="button" onClick={() => switchMode('signin')}>Sign In</button></>
        ) : (
          <>Want to help manage WeCooked recipes? <button type="button" onClick={() => switchMode('apply')}>Apply as Moderator</button></>
        )}
      </div>
    </>
  );

  if (applying) {
    return (
      <ModeratorApplicationFrame>
        {formContent}
      </ModeratorApplicationFrame>
    );
  }

  return (
    <StaffSignInFrame>
      {notice && <div className="wc-settings-success" role="status">{notice}</div>}
      <form className="wc-ticket-form" onSubmit={submit} noValidate aria-busy={submitting}>
        <div className="wc-ticket-field">
          <label htmlFor="staff-auth-email"><b aria-hidden="true">01</b> Email</label>
          <input
            id="staff-auth-email"
            type="email"
            value={email}
            onChange={(e) => updateField('email', e.target.value, setEmail)}
            placeholder="you@example.com"
            autoComplete="username"
            maxLength={EMAIL_MAX_CHARS}
            required
            aria-invalid={Boolean(fieldErrors.email?.length)}
            aria-describedby={fieldErrors.email?.length ? 'staff-email-error' : undefined}
          />
          <FieldErrors id="staff-email-error" messages={fieldErrors.email} />
        </div>
        <div className="wc-ticket-field">
          <div className="wc-ticket-field__head">
            <label htmlFor="staff-auth-password"><b aria-hidden="true">02</b> Password</label>
            <button type="button" className="wc-ticket-link" onClick={() => switchMode('forgot')} aria-label="Forgot password?">Forgot it?</button>
          </div>
          <div className="wc-ticket-field__wrap">
            <input
              id="staff-auth-password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => updateField('password', e.target.value, setPassword)}
              placeholder="Your password"
              autoComplete="current-password"
              required
              aria-invalid={Boolean(fieldErrors.password?.length)}
              aria-describedby={fieldErrors.password?.length ? 'staff-password-error' : undefined}
            />
            <button type="button" className="wc-ticket-show" onClick={() => setShowPassword((shown) => !shown)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          <FieldErrors id="staff-password-error" messages={fieldErrors.password} />
        </div>
        {error && <div className="wc-auth-error" role="alert"><AlertCircle size={14} /> {error}</div>}
        <button type="submit" className="wc-ticket-submit" disabled={submitting}>
          {submitting ? 'Please wait…' : 'Start my shift'} <ArrowRight size={15} />
        </button>
      </form>
      <div className="wc-ticket-switch">
        <span>New to the team?</span>
        <button type="button" onClick={() => switchMode('apply')}>Apply to be a Moderator →</button>
      </div>
    </StaffSignInFrame>
  );
}

function ActionError({ message }) {
  return message ? <div className="wc-auth-error" role="alert"><AlertCircle size={14} /> {message}</div> : null;
}

// Moderator application form. One plain-text answer plus an acceptance of the
// guidelines; nothing else is collected. Rules come from @wecooked/contracts so
// the form and the API can never disagree. `<` and `>` are not typeable.
function ModeratorApplicationForm({ onSubmit, submitLabel = 'Submit Application' }) {
  const [statement, setStatement] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problems = validateApplicationDetails({ statement, guidelinesAccepted: accepted });
  const length = [...normalizeModeratorStatement(statement)].length;
  const invalid = problems.statement.length > 0 || problems.guidelines.length > 0;

  async function submit(event) {
    event.preventDefault();
    setShowErrors(true);
    if (invalid || busy) return;
    setBusy(true); setError('');
    try { await onSubmit({ statement, guidelinesAccepted: accepted }); }
    catch (requestError) { setError(staffErrorMessage(requestError)); }
    finally { setBusy(false); }
  }

  return (
    <form className="wc-apply-form" onSubmit={submit} noValidate>
      <div className="wc-auth-field">
        <label htmlFor="moderator-statement">Why do you want to moderate, and what cooking or recipe experience do you have?</label>
        <textarea
          id="moderator-statement"
          className="wc-apply-form__textarea"
          rows={7}
          maxLength={MODERATOR_STATEMENT_MAX_CHARS}
          value={statement}
          onChange={(event) => setStatement(event.target.value.replace(/[<>]/g, ''))}
          aria-invalid={showErrors && problems.statement.length > 0}
          aria-describedby="moderator-statement-help"
          disabled={busy}
        />
        <div id="moderator-statement-help" className="wc-apply-form__help">
          <span>Plain text, up to {MODERATOR_STATEMENT_MAX_PARAGRAPHS} paragraphs. No links.</span>
          <span>{length}/{MODERATOR_STATEMENT_MAX_CHARS}</span>
        </div>
        {showErrors && problems.statement.map((message) => (
          <div key={message} className="wc-auth-field-error" role="alert">{message}</div>
        ))}
      </div>

      <fieldset className="wc-apply-form__guidelines">
        <legend>Moderator guidelines</legend>
        <ul>{MODERATOR_GUIDELINES.map((item) => <li key={item}>{item}</li>)}</ul>
        <label className="wc-apply-form__check">
          <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} disabled={busy} />
          <span>I have read and agree to the moderator guidelines.</span>
        </label>
        {showErrors && problems.guidelines.map((message) => (
          <div key={message} className="wc-auth-field-error" role="alert">{message}</div>
        ))}
      </fieldset>

      <ActionError message={error} />
      <button type="submit" className="wc-btn-primary wc-auth-submit" disabled={busy}>{busy ? 'Submitting…' : submitLabel}</button>
    </form>
  );
}

export function ConsumerScreen({ user, notice, onApply, onSignOut }) {
  return (
    <SupportingAuthFrame icon={<ShieldAlert size={20} />} eyebrow="Account active" title="Staff access not enabled" subtitle={<>You&rsquo;re signed in as <strong>{user?.email}</strong>. This valid account does not currently have Staff Portal access.</>}>
      {notice && <div className="wc-support-auth__notice" role="status">{notice}</div>}
      <p className="wc-support-auth__prompt">Want to help manage WeCooked recipes? Tell us a little about yourself and an admin will review your Moderator application.</p>
      <ModeratorApplicationForm onSubmit={onApply} submitLabel="Apply as Moderator" />
      <div className="wc-auth-switch"><button type="button" onClick={onSignOut}>Sign Out</button></div>
    </SupportingAuthFrame>
  );
}

export function VerifyEmailState({ user, onResend, onRefresh, onSignOut }) {
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function run(kind, action) {
    setBusy(kind); setMessage(''); setError('');
    try { await action(); if (kind === 'resend') setMessage(`Verification email sent to ${user?.email}.`); }
    catch (requestError) { setError(staffErrorMessage(requestError)); }
    finally { setBusy(''); }
  }
  return (
    <SupportingAuthFrame icon={<Mail size={20} />} eyebrow="Verification required" title="Verify your email" subtitle={<>Confirm <strong>{user?.email}</strong> before your Moderator application can move forward.</>}>
      <div className="wc-support-auth__step"><Clock size={17} /> <span>Open the verification email, follow its link, then refresh your status.</span></div>
      {message && <div className="wc-support-auth__notice" role="status">{message}</div>}
      <ActionError message={error} />
      <button type="button" className="wc-btn-primary wc-auth-submit" onClick={() => run('resend', onResend)} disabled={Boolean(busy)}>{busy === 'resend' ? 'Sending…' : 'Resend Verification Email'}</button>
      <button type="button" className="wc-btn-secondary wc-auth-submit" onClick={() => run('refresh', onRefresh)} disabled={Boolean(busy)}>{busy === 'refresh' ? 'Refreshing…' : 'Refresh Status'}</button>
      <div className="wc-auth-switch"><button type="button" onClick={onSignOut}>Sign Out</button></div>
    </SupportingAuthFrame>
  );
}

export function PendingState({ onRefresh, onSignOut }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function refresh() {
    setBusy(true); setError('');
    try { await onRefresh(); } catch (requestError) { setError(staffErrorMessage(requestError)); }
    finally { setBusy(false); }
  }
  return (
    <SupportingAuthFrame icon={<Clock size={20} />} eyebrow="Application status" title="Under review" subtitle="Your Moderator application is waiting for Admin review. We don’t provide an approval timeline.">
      <div className="wc-support-auth__step"><CheckCircle2 size={17} /> <span>Email verified</span></div>
      <div className="wc-support-auth__step"><Clock size={17} /> <span>Moderator application pending Admin review</span></div>
      <ActionError message={error} />
      <button type="button" className="wc-btn-primary wc-auth-submit" onClick={refresh} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh Status'}</button>
      <div className="wc-auth-switch"><button type="button" onClick={onSignOut}>Sign Out</button></div>
    </SupportingAuthFrame>
  );
}

export function RejectedState({ reason, onApplyAgain, onSignOut }) {
  return (
    <SupportingAuthFrame icon={<XCircle size={20} />} eyebrow="Application status" title="Application not approved" subtitle="Your account remains active. You can review the decision and submit a new Moderator application.">
      {reason && <div className="wc-support-auth__reason"><strong>Reason</strong><span>{reason}</span></div>}
      <ModeratorApplicationForm onSubmit={onApplyAgain} submitLabel="Apply Again" />
      <div className="wc-auth-switch"><button type="button" onClick={onSignOut}>Sign Out</button></div>
    </SupportingAuthFrame>
  );
}

export function StaffBootstrapError({ message, onRetry, onSignOut }) {
  return (
    <SupportingAuthFrame icon={<AlertCircle size={20} />} eyebrow="Connection issue" title="Staff Portal unavailable" subtitle={message}>
      <button type="button" className="wc-btn-primary wc-auth-submit" onClick={() => Promise.resolve(onRetry()).catch(() => {})}>Try Again</button>
      <div className="wc-auth-switch"><button type="button" onClick={onSignOut}>Sign Out</button></div>
    </SupportingAuthFrame>
  );
}

export function StaffPortalScreenStyles() {
  return <style>{`
    .wc-btn-secondary { display:flex; align-items:center; justify-content:center; gap:6px; background:transparent; color:var(--sage-deep); border:1px solid var(--sage-mid); padding:9px 16px; border-radius:8px; font-size:14px; font-weight:600; }
    .wc-btn-secondary:disabled { opacity:.6; cursor:default; }
    .wc-auth-field-errors { margin:5px 0 0; padding-left:18px; color:var(--clay); font-size:12px; line-height:1.4; }
    .wc-pw-requirements { margin:-4px 0 14px; }
    .wc-pw-title { margin-bottom:6px; color:var(--ink); font-size:12px; font-weight:700; }
    .wc-pw-requirements .wc-pw-checklist { margin:0; }
    .wc-pw-complete { margin-top:7px; color:var(--sage-deep); font-size:12px; font-weight:700; }
  `}</style>;
}
