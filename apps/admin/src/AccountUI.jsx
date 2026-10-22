import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Accessibility, AlertCircle, Check, ChevronDown, ChevronRight, Eye, EyeOff, HelpCircle, LogOut, Settings, Sun, X,
} from 'lucide-react';
import { containDialogTab } from './dialogFocus.js';
import { ThemeControl, applyTheme } from './ThemeControl.jsx';
import { FieldErrors } from './StaffPortalScreens.jsx';
import { MfaSettingsSection } from './StaffMfaScreens.jsx';
import {
  hasStaffAuthErrors, passwordRequirementState, STAFF_PASSWORD_UI_MESSAGES, validateCurrentPassword, validateStaffName,
} from './staffContracts.js';
import { staffErrorMessage, staffFieldErrors } from './staffErrorMessage.js';

// useLayoutEffect warns when rendered on the server (tests, SSR); fall back to useEffect there.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function initials(name, email) {
  const source = (name || '').trim();
  if (source) {
    const parts = source.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return (email || '?').trim().slice(0, 2).toUpperCase();
}

const roleLabel = (role) => (role ? `${role[0].toUpperCase()}${role.slice(1)}` : 'Admin');

// ---------------------------------------------------------------------------
// Account menu
// ---------------------------------------------------------------------------
function MenuRow({ icon: Icon, title, subtitle, onClick, chevron = true, tone = '', ...rest }) {
  return <button type="button" className={`wc-acct-row ${tone}`} onClick={onClick} {...rest}>
    <span className="wc-acct-tile" aria-hidden="true"><Icon size={17} /></span>
    <span className="wc-acct-copy"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
    {chevron && <ChevronRight size={16} className="wc-acct-chevron" aria-hidden="true" />}
  </button>;
}

const APPEARANCE_OPTIONS = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Auto']];

export function ProfileMenu({
  account, open, onToggle, onClose, onSignOut,
  onOpenSettings, onOpenHelp, onOpenDisplay,
  theme = 'system', onThemeChange = () => {},
}) {
  const container = useRef(null);
  const trigger = useRef(null);
  const [menuPosition, setMenuPosition] = useState(null);

  // The menu is wider than the sidebar (which clips overflow), so it is placed from the
  // trigger's on-screen position rather than inside the sidebar's box.
  useIsomorphicLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (rect) setMenuPosition({ left: Math.max(12, rect.left), bottom: window.innerHeight - rect.top + 10 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!container.current?.contains(event.target)) onClose(); };
    const escape = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    const current = container.current;
    current?.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); current?.removeEventListener('keydown', escape); };
  }, [open, onClose]);
  if (!account) return null;

  return (
    <div className="wc-profile" ref={container} onBlur={(event) => {
      if (open && !event.currentTarget.contains(event.relatedTarget)) onClose();
    }}>
      <button
        ref={trigger}
        className="wc-profile-btn"
        onClick={onToggle}
        aria-label={open ? 'Close account menu' : 'Open account menu'}
        aria-expanded={open}
        aria-controls={open ? 'wc-account-menu' : undefined}
      >
        <span className="wc-profile-avatar">{initials(account.name, account.email)}<i className="wc-acct-online" aria-hidden="true" /></span>
        <span className="wc-profile-info">
          <span className="wc-profile-name">{account.name || roleLabel(account.role)}</span>
          <span className="wc-profile-email">{account.email}</span>
        </span>
        <ChevronDown size={15} className={`wc-profile-chevron ${open ? 'open' : ''}`} />
      </button>

      {open && (
        <div className="wc-profile-dropdown wc-account-menu" id="wc-account-menu"
          style={menuPosition ? { left: menuPosition.left, bottom: menuPosition.bottom } : undefined}>
          <div className="wc-acct-head">
            <span className="wc-acct-avatar" aria-hidden="true">{initials(account.name, account.email)}</span>
            <span className="wc-acct-copy"><strong>{account.name || roleLabel(account.role)}</strong><small>{account.email}</small></span>
            <span className="wc-acct-badge">{roleLabel(account.role)}</span>
          </div>

          <div className="wc-acct-group">
            <MenuRow icon={Settings} title="Settings & privacy" subtitle="Your name and password" onClick={onOpenSettings} />
            <MenuRow icon={HelpCircle} title="Help & support" subtitle="Guides and contact" onClick={onOpenHelp} />
          </div>
          <div className="wc-acct-sep" />
          <div className="wc-acct-group">
            <div className="wc-acct-row wc-acct-static">
              <span className="wc-acct-tile" aria-hidden="true"><Sun size={17} /></span>
              <span className="wc-acct-copy"><strong id="wc-acct-appearance-label">Appearance</strong></span>
              <div className="wc-acct-seg" role="radiogroup" aria-labelledby="wc-acct-appearance-label">
                {APPEARANCE_OPTIONS.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={theme === value}
                  onClick={(event) => applyTheme(value, event, onThemeChange)}>{label}</button>)}
              </div>
            </div>
            <MenuRow icon={Accessibility} title="Display & accessibility" subtitle="Motion and display options" onClick={onOpenDisplay} />
          </div>
          <div className="wc-acct-sep" />
          <div className="wc-acct-group">
            <MenuRow icon={LogOut} title="Log out" chevron={false} tone="danger" onClick={onSignOut} />
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------
export function AccountDialog({ onClose, label, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    const current = dialog.current;
    const restore = document.querySelector('.wc-profile-btn') || document.querySelector('.wc-mobile-menu');
    current.showModal();
    return () => {
      current.close();
      if (restore?.isConnected && restore.getClientRects().length) restore.focus();
      else document.querySelector('.wc-mobile-menu')?.focus();
    };
  }, []);
  return <dialog ref={dialog} className="wc-modal-overlay wc-account-dialog" aria-label={label} onKeyDown={containDialogTab}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>{children}</dialog>;
}

function ModalFrame({ title, subtitle, onClose, small = false, children }) {
  return <div className={`wc-acct-modal ${small ? 'small' : ''}`} onClick={(event) => event.stopPropagation()}>
    <header className="wc-acct-modal-head">
      <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="wc-acct-close" onClick={onClose} aria-label="Close"><X size={16} aria-hidden="true" /></button>
    </header>
    {children}
  </div>;
}

function PasswordField({ id, label, value, onChange, autoComplete, invalid, describedBy }) {
  const [shown, setShown] = useState(false);
  return <div className="wc-acct-field">
    <label htmlFor={id}>{label}</label>
    <div className="wc-acct-input">
      <input id={id} type={shown ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete}
        required aria-invalid={invalid} aria-describedby={describedBy} />
      <button type="button" className="wc-acct-eye" aria-pressed={shown} aria-label={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        onClick={() => setShown((value) => !value)}>{shown ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}</button>
    </div>
  </div>;
}

/** Four-step strength from how many of the five rules the new password meets. */
export function passwordStrength(state, password) {
  if (!password) return { steps: 0, label: '' };
  const met = state.requirements.filter(({ met: ok }) => ok).length;
  if (met <= 2) return { steps: 1, label: 'Weak' };
  if (met === 3) return { steps: 2, label: 'Fair' };
  if (met === 4 || !state.meetsRequirements) return { steps: 3, label: 'Good' };
  return { steps: 4, label: 'Strong' };
}

function StrengthMeter({ state, password }) {
  const { steps, label } = passwordStrength(state, password);
  return <div className="wc-acct-strength">
    <div className={`wc-acct-bars steps-${steps}`} role="img" aria-label={label ? `Password strength: ${label}` : 'Password strength: not started'}>
      <i /><i /><i /><i />
    </div>
    <span aria-live="polite">{label}</span>
  </div>;
}

function RequirementChips({ state }) {
  return <div id="staff-password-requirements" className="wc-acct-reqs">
    <ul>
      {state.requirements.map(({ message, label, met }) => <li key={message} className={met ? 'met' : ''}
        aria-label={`${met ? 'Met' : 'Pending'}: ${label}`}>
        <span aria-hidden="true">{met ? <Check size={12} /> : null}</span>{label}
      </li>)}
    </ul>
    {state.hasUnsupportedCharacters && <p className="wc-pw-context-error" role="status">{STAFF_PASSWORD_UI_MESSAGES.UNSUPPORTED}</p>}
    {state.isTooLong && <p className="wc-pw-context-error" role="status">{STAFF_PASSWORD_UI_MESSAGES.MAX_BYTES}</p>}
  </div>;
}

export function SettingsModal({ account, onClose, onUpdateProfile, onChangePassword, mfa = null, onStartMfa, onConfirmMfa }) {
  const [tab, setTab] = useState('profile');
  const [name, setName] = useState(account.name || '');
  const [profileFieldErrors, setProfileFieldErrors] = useState({});
  const [profileError, setProfileError] = useState('');
  const [profileSaved, setProfileSaved] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordFieldErrors, setPasswordFieldErrors] = useState({});
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const profileDirty = name.trim() !== (account.name || '').trim();
  const passwordState = passwordRequirementState(newPassword);
  const confirmTouched = confirmNewPassword.length > 0;
  const passwordsMatch = newPassword === confirmNewPassword;
  const passwordReady = currentPassword.length > 0 && passwordState.meetsRequirements && passwordsMatch && confirmTouched;
  const tabs = [['profile', 'Profile'], ['password', 'Password'], ...(mfa ? [['security', 'Two-factor']] : [])];

  async function submitProfile(e) {
    e.preventDefault();
    const fieldErrors = { name: validateStaffName(name) };
    setProfileFieldErrors(fieldErrors);
    setProfileError('');
    setProfileSaved(false);
    if (hasStaffAuthErrors(fieldErrors)) return;
    setSavingProfile(true);
    try {
      await onUpdateProfile({ name });
      setName(name.trim());
      setProfileSaved(true);
    } catch (err) {
      const apiFieldErrors = staffFieldErrors(err, ['name']);
      setProfileFieldErrors(apiFieldErrors);
      if (!hasStaffAuthErrors(apiFieldErrors)) {
        setProfileError(staffErrorMessage(err, 'Unable to update your name.'));
      }
    } finally {
      setSavingProfile(false);
    }
  }

  async function submitPassword(e) {
    e.preventDefault();
    const fieldErrors = {
      currentPassword: validateCurrentPassword(currentPassword),
      newPassword: passwordState.errors,
      confirmNewPassword: passwordsMatch ? [] : ['New passwords don’t match.'],
    };
    setPasswordFieldErrors(fieldErrors);
    setPasswordError('');
    if (hasStaffAuthErrors(fieldErrors)) return;
    setSavingPassword(true);
    try {
      await onChangePassword({ currentPassword, newPassword });
    } catch (err) {
      const apiFieldErrors = staffFieldErrors(err, ['currentPassword', 'newPassword']);
      setPasswordFieldErrors(apiFieldErrors);
      if (!hasStaffAuthErrors(apiFieldErrors)) {
        setPasswordError(staffErrorMessage(err, 'Unable to update your password.'));
      }
    } finally {
      setSavingPassword(false);
    }
  }

  function onTabKeyDown(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.findIndex(([id]) => id === tab);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    setTab(tabs[next][0]);
    document.getElementById(`settings-tab-${tabs[next][0]}`)?.focus();
  }

  return (
    <AccountDialog onClose={onClose} label="Settings and privacy">
      <ModalFrame title="Settings & privacy" subtitle={mfa ? `Manage your ${roleLabel(account.role).toLowerCase()} profile, password and two-factor sign-in.` : `Manage your ${roleLabel(account.role).toLowerCase()} profile and password.`} onClose={onClose}>
        <div className="wc-acct-tabs" role="tablist" aria-label="Settings sections" onKeyDown={onTabKeyDown}>
          {tabs.map(([id, label]) => <button key={id} type="button" role="tab" id={`settings-tab-${id}`} aria-selected={tab === id}
            aria-controls={`settings-panel-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>{label}</button>)}
        </div>

        {tab === 'profile' && <form id="settings-panel-profile" role="tabpanel" aria-labelledby="settings-tab-profile" onSubmit={submitProfile}>
          <div className="wc-acct-idcard">
            <span className="wc-acct-avatar" aria-hidden="true">{initials(account.name, account.email)}</span>
            <span className="wc-acct-copy"><strong>{account.name || 'Admin'}</strong><small>{account.email}</small>
              <span className="wc-acct-badge small">{roleLabel(account.role)}</span></span>
          </div>
          <div className="wc-acct-field">
            <label htmlFor="settings-name">Display name</label>
            <div className="wc-acct-input">
              <input id="settings-name" value={name} required
                onChange={(e) => { setName(e.target.value); setProfileFieldErrors({}); setProfileSaved(false); }}
                aria-invalid={Boolean(profileFieldErrors.name?.length)}
                aria-describedby={`settings-name-hint${profileFieldErrors.name?.length ? ' settings-name-error' : ''}`} />
            </div>
            <p className="wc-acct-hint" id="settings-name-hint">Shown in the sidebar and in audit logs.</p>
          </div>
          <FieldErrors id="settings-name-error" messages={profileFieldErrors.name} />
          <div className="wc-acct-field">
            <label htmlFor="settings-email">Email</label>
            <div className="wc-acct-input readonly">
              <input id="settings-email" value={account.email || ''} readOnly aria-readonly="true" aria-describedby="settings-email-hint" />
            </div>
            <p className="wc-acct-hint" id="settings-email-hint">Your email can’t be changed here. Ask whoever manages admin access.</p>
          </div>
          {profileError && <div className="wc-acct-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {profileError}</div>}
          {profileSaved && <div className="wc-acct-success" role="status"><Check size={14} aria-hidden="true" /> Name updated.</div>}
          <footer className="wc-acct-actions">
            <button type="button" className="wc-acct-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="wc-acct-btn primary" disabled={savingProfile || !profileDirty}>{savingProfile ? 'Saving…' : 'Save changes'}</button>
          </footer>
        </form>}

        {tab === 'password' && <form id="settings-panel-password" role="tabpanel" aria-labelledby="settings-tab-password" onSubmit={submitPassword}>
          <PasswordField id="settings-current-password" label="Current password" value={currentPassword} autoComplete="current-password"
            onChange={(e) => { setCurrentPassword(e.target.value); setPasswordFieldErrors({}); }}
            invalid={Boolean(passwordFieldErrors.currentPassword?.length)}
            describedBy={passwordFieldErrors.currentPassword?.length ? 'settings-current-password-error' : undefined} />
          <FieldErrors id="settings-current-password-error" messages={passwordFieldErrors.currentPassword} />
          <PasswordField id="settings-new-password" label="New password" value={newPassword} autoComplete="new-password"
            onChange={(e) => { setNewPassword(e.target.value); setPasswordFieldErrors({}); }}
            invalid={Boolean(passwordFieldErrors.newPassword?.length)}
            describedBy="staff-password-requirements settings-new-password-error" />
          <FieldErrors id="settings-new-password-error" messages={passwordFieldErrors.newPassword} />
          <StrengthMeter state={passwordState} password={newPassword} />
          <RequirementChips state={passwordState} />
          <PasswordField id="settings-confirm-password" label="Confirm new password" value={confirmNewPassword} autoComplete="new-password"
            onChange={(e) => { setConfirmNewPassword(e.target.value); setPasswordFieldErrors({}); }}
            invalid={Boolean(passwordFieldErrors.confirmNewPassword?.length) || (confirmTouched && !passwordsMatch)}
            describedBy="settings-confirm-status" />
          <FieldErrors id="settings-confirm-password-error" messages={passwordFieldErrors.confirmNewPassword} />
          <p id="settings-confirm-status" className={`wc-acct-match ${passwordsMatch ? 'ok' : 'bad'}`} role="status">
            {confirmTouched && (passwordsMatch ? <><Check size={13} aria-hidden="true" /> Passwords match</> : 'Passwords don’t match yet')}
          </p>
          {passwordError && <div className="wc-acct-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {passwordError}</div>}
          <footer className="wc-acct-actions">
            <button type="submit" className="wc-acct-btn primary" disabled={savingPassword || !passwordReady}>{savingPassword ? 'Updating…' : 'Update password'}</button>
          </footer>
        </form>}

        {tab === 'security' && mfa && <div id="settings-panel-security" role="tabpanel" aria-labelledby="settings-tab-security">
          <MfaSettingsSection mfa={mfa} onStart={onStartMfa} onConfirm={onConfirmMfa} />
        </div>}
      </ModalFrame>
    </AccountDialog>
  );
}

const HELP_FAQS = [
  {
    q: 'Where is my data stored?',
    a: 'Ingredients, substitutions, recipes, users, and staff applications live in the WeCooked backend (REST API + MongoDB). The backend also determines Staff Portal access and displayed identity.',
  },
  {
    q: 'How do I add another admin?',
    a: 'There is no public Admin signup or in-app Admin promotion. Admin provisioning remains an out-of-band operational process. The public Staff Portal application creates only a normal user account and a Moderator application.',
  },
  {
    q: 'I lost my password — now what?',
    a: 'Click “Forgot password?” on the sign-in screen and follow the reset link sent to your email.',
  },
];

export function HelpModal({ onClose }) {
  return (
    <AccountDialog onClose={onClose} label="Help and support">
      <ModalFrame title="Help & support" subtitle="Answers to the questions we hear most." onClose={onClose}>
        <ul className="wc-acct-faq">
          {HELP_FAQS.map((item) => <li key={item.q}><strong>{item.q}</strong><p>{item.a}</p></li>)}
        </ul>
        <footer className="wc-acct-actions"><button type="button" className="wc-acct-btn primary" onClick={onClose}>Got it</button></footer>
      </ModalFrame>
    </AccountDialog>
  );
}

export function DisplayModal({ prefs, onChange, onClose }) {
  return (
    <AccountDialog onClose={onClose} label="Display and accessibility">
      <ModalFrame title="Display & accessibility" subtitle="Choose how the dashboard looks and moves." onClose={onClose}>
        <div className="wc-acct-setting">
          <div><strong>Color theme</strong><small>Choose Light, Dark, or follow your system.</small></div>
          <ThemeControl value={prefs.theme} onChange={(theme) => onChange({ theme })} />
        </div>
        <div className="wc-acct-setting">
          <div><strong id="reduce-motion-label">Reduce motion</strong><small>Turn off hover and transition animations.</small></div>
          <button type="button" className={`wc-toggle ${prefs.reduceMotion ? 'on' : ''}`} role="switch" aria-checked={prefs.reduceMotion}
            aria-labelledby="reduce-motion-label" onClick={() => onChange({ reduceMotion: !prefs.reduceMotion })}>
            <span className="wc-toggle-knob" />
          </button>
        </div>
        <footer className="wc-acct-actions"><button type="button" className="wc-acct-btn primary" onClick={onClose}>Done</button></footer>
      </ModalFrame>
    </AccountDialog>
  );
}

export function LogoutConfirmModal({ onCancel, onConfirm }) {
  return (
    <AccountDialog onClose={onCancel} label="Confirm logout">
      <ModalFrame title="Log out?" subtitle="You’ll need to sign in again to get back into the dashboard." onClose={onCancel} small>
        <footer className="wc-acct-actions">
          <button type="button" className="wc-acct-btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="wc-acct-btn primary" onClick={onConfirm}>Log out</button>
        </footer>
      </ModalFrame>
    </AccountDialog>
  );
}
