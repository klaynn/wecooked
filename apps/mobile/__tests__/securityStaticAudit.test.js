// Security final-frontend port — static source validation.
//
// The teammate SecurityScreen (commit c1c86ed) is entirely fake: a "demo"
// disclaimer, a password form that never calls a backend, and a 2FA Switch
// persisted only to AsyncStorage. WeCooked security architecture wins over
// that implementation per the port brief. This screen instead:
//   - changes the real password via POST /auth/change-password
//     (authService.changePassword), then signs out for real (the backend
//     revokes every session on a successful change, so staying "logged in"
//     locally would be a lie);
//   - shows the real linked-Google-account state from user.authIdentities
//     and offers the real AuthContext.linkGoogle() — never an "Unlink"
//     action, because no unlink endpoint exists;
//   - offers the one real session-wide action that exists
//     (AuthContext.signOutEverywhere(), i.e. POST /auth/logout-all) since no
//     per-device session list endpoint exists;
//   - offers real authenticator-app enrollment (MOBILE-SEC2 contract 4.3) —
//     never a toggle with nothing behind it.
// Account deletion and biometric lock are absent from the teammate screen
// itself, so nothing is ported or fabricated for either. The mobile
// workspace has no RN renderer (see jest.config.js), so these invariants are
// encoded as source assertions.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const raw = read('screens/SecurityScreen.js');
const code = stripComments(raw);

describe('Security never fakes a credential or security action', () => {
  it('never claims a demo/no-real-password disclaimer — WeCooked passwords are real', () => {
    expect(code).not.toMatch(/demo/i);
    expect(code).not.toMatch(/doesn't check a real password/i);
  });

  it('never stores a password locally, in any form', () => {
    expect(code).not.toMatch(/AsyncStorage/);
    expect(code).not.toMatch(/loadJSON|saveJSON/);
    expect(code).not.toMatch(/wecooked:twoFactor/);
    expect(code).not.toMatch(/SecureStore/);
  });

  it('never exposes a refresh/access/id token, or any client secret', () => {
    expect(code).not.toMatch(/accessToken|refreshToken|idToken/);
    expect(code).not.toMatch(/clientId|CLIENT_ID|apiKey|API_KEY|secret|Bearer /i);
  });
});

describe('Change Password calls the real backend and handles its real outcome', () => {
  it('imports authService and calls the real change-password endpoint', () => {
    expect(raw).toMatch(/import \* as authService from '\.\.\/api\/authService'/);
    expect(code).toMatch(/await authService\.changePassword\(\{ currentPassword, newPassword \}\)/);
  });

  it('validates current/new/confirmation fields client-side before ever calling the backend', () => {
    expect(code).toMatch(/getLegacyPasswordValidationError\(currentPassword/);
    expect(code).toMatch(/getNewPasswordValidationError\(newPassword\)/);
    expect(code).toMatch(/newPassword === confirmPassword/);
  });

  it('maps real backend failures through the shared error-message mapper, never a fabricated message', () => {
    expect(raw).toMatch(/getAuthErrorMessage,/);
    expect(raw).toMatch(/from '\.\.\/api\/errorMessages'/);
    expect(code).toMatch(/setPwError\(getAuthErrorMessage\(err\)\)/);
  });

  it('signs out for real after a successful change — the backend already revoked every session', () => {
    expect(code).toMatch(/onPress: \(\) => signOut\(\)/);
  });

  it('never shows a fabricated success state without actually calling the backend', () => {
    // The old teammate/WeCooked "Security updated" fake-save message must be gone.
    expect(code).not.toMatch(/Security updated/);
    expect(code).not.toMatch(/Your (changes|preferences) have been saved/);
  });
});

describe('authService exposes the real authenticated change-password call', () => {
  const authService = fs.readFileSync(path.join(SRC, 'api/authService.js'), 'utf8');

  it('POSTs to /auth/change-password with currentPassword/newPassword only', () => {
    expect(authService).toMatch(/export function changePassword\(\{ currentPassword, newPassword \}\)/);
    expect(authService).toMatch(/api\.post\('\/auth\/change-password'/);
  });
});

describe('errorMessages maps the real change-password backend codes', () => {
  const errorMessages = fs.readFileSync(path.join(SRC, 'api/errorMessages.js'), 'utf8');

  it('maps AUTH_CURRENT_PASSWORD_INVALID and AUTH_PASSWORD_CHANGE_UNAVAILABLE to safe strings', () => {
    expect(errorMessages).toMatch(/case 'AUTH_CURRENT_PASSWORD_INVALID':/);
    expect(errorMessages).toMatch(/case 'AUTH_PASSWORD_CHANGE_UNAVAILABLE':/);
  });
});

describe('Linked Accounts reflects real server state, never a fake linked/unlinked toggle', () => {
  it('derives Google-linked status from the real user.authIdentities', () => {
    expect(code).toMatch(
      /const googleLinked = \(user\?\.authIdentities \|\| \[\]\)\.some\(\(identity\) => identity\.provider === 'google'\)/
    );
  });

  it('links via the real AuthContext.linkGoogle(), never a local-only toggle', () => {
    expect(raw).toMatch(/import \{ useAuth \} from '\.\.\/context\/AuthContext'/);
    expect(code).toMatch(/const \{ user, signOut, signOutEverywhere, linkGoogle, refreshUser, deactivate, confirmMfaEnrollment, disableMfa \} = useAuth\(\)/);
    expect(code).toMatch(/await linkGoogle\(\)/);
  });

  it('never offers an Unlink action — no unlink endpoint exists', () => {
    expect(code).not.toMatch(/[Uu]nlink/);
  });

  it('checks native availability before attempting a link, honest when unavailable', () => {
    expect(raw).toMatch(/import \{ isAvailable as isGoogleAvailable \} from '\.\.\/auth\/googleAuthFlow'/);
    expect(code).toMatch(/const googleAvailable = isGoogleAvailable\(\)/);
    expect(code).toMatch(/GOOGLE_UNAVAILABLE/);
  });
});

describe('Sessions offers only the real, already-wired sign-out-everywhere action', () => {
  it('calls the real AuthContext.signOutEverywhere(), never a fabricated device list', () => {
    expect(code).toMatch(/onPress: \(\) => signOutEverywhere\(\)/);
  });

  it('never renders a fabricated list of devices/sessions', () => {
    expect(code).not.toMatch(/devices\.map\(/);
    expect(code).not.toMatch(/sessions\.map\(/);
    expect(code).not.toMatch(/deviceList/i);
  });
});

describe('Two-factor authentication is a real enrollment flow, never a fake toggle', () => {
  it('has no Switch and no locally persisted two-factor flag', () => {
    expect(code).not.toMatch(/<Switch/);
    expect(code).not.toMatch(/setTwoFactor/);
    expect(code).not.toMatch(/AsyncStorage|SecureStore/);
  });

  it('starts and confirms enrollment through the real endpoints and warns that codes appear once', () => {
    expect(code).toMatch(/authService[.]startMfaEnrollment[(][)]/);
    expect(code).toMatch(/confirmMfaEnrollment[(][{] enrollmentId/);
    expect(code).toMatch(/appear only once/);
    expect(code).not.toMatch(/Coming soon/);
  });

  it('never logs the setup key; it leaves the screen only through the user\'s own copy / share / open-authenticator actions', () => {
    expect(code).not.toMatch(/console[.]/);
    // Product decision (owner): the key must be copyable so it can be entered in an authenticator app.
    // The only outlets are the explicit buttons, never a silent clipboard write or a log.
    expect(code).not.toMatch(/Clipboard/);
    expect([...code.matchAll(/Share[.]share\(/g)]).toHaveLength(1);
    expect(code).toMatch(/Share[.]share\(\{ message: mfaEnrollment[.]setupKey \}\)/);
    expect([...code.matchAll(/Linking[.]openURL\(mfaEnrollment[.]provisioningUri\)/g)]).toHaveLength(1);
  });
});

describe('real account deactivation remains available without fabricated biometric controls', () => {
  it('keeps the explicit deactivation confirmation and preserves the real AuthContext action', () => {
    expect(code).toMatch(/DEACTIVATE ACCOUNT/);
    expect(code).toMatch(/value=\{deactivateConfirmation\}/);
    expect(code).toContain("deactivateConfirmation.trim().toUpperCase() === 'DEACTIVATE'");
    expect(code).toMatch(/await deactivate\(\{ currentPassword: deactivatePassword \}\)/);
    expect(code).not.toMatch(/[Dd]elete [Aa]ccount/);
    expect(code).not.toMatch(/deleteAccount/i);
    expect(code).not.toMatch(/[Bb]iometric/);
    expect(code).not.toMatch(/LocalAuthentication/);
  });
});

describe('Security forms use the teammate open form layout with individual input borders', () => {
  it('does not nest account forms in extra outlined cards', () => {
    expect(code).toMatch(/EMAIL CHANGE<\/Text>\s*<View style=\{styles\.card\}>\s*<View style=\{styles\.emailSummary\}>/);
    expect(code).toMatch(/styles\.emailSummary[\s\S]*?Cancel request[\s\S]*?<\/View>\s*<\/View>\s*<Input label="New Email"/);
    expect(code).toMatch(/CHANGE PASSWORD<\/Text>\s*<Input/);
    expect(code).toMatch(/DEACTIVATE ACCOUNT<\/Text>\s*<Text style=\{\[styles\.rowSub, styles\.deactivationCopy\]\}>/);
    expect(code).not.toMatch(/styles\.formCard|styles\.passwordCard/);
    expect(code).toMatch(/card:\s*\{[\s\S]*?borderWidth:\s*1[\s\S]*?borderColor:\s*colors\.hairline/);
    expect(code).toMatch(/EMAIL VERIFICATION<\/Text>[\s\S]*?<View style=\{styles\.card\}>/);
    expect(code).toMatch(/LINKED ACCOUNTS<\/Text>[\s\S]*?<View style=\{styles\.card\}>/);
  });

  it('keeps the authenticated email in a compact read-only summary with concise secondary help', () => {
    expect(code).toMatch(/<View style=\{styles\.emailSummaryContent\}>\s*<Text style=\{styles\.emailSummaryLabel\}>Current email<\/Text>\s*<Text style=\{styles\.emailSummaryValue\}>\{user\?\.email\}<\/Text>/);
    expect(code).toMatch(/emailSummaryContent:\s*\{[^}]*alignSelf: 'stretch'/);
    expect(code).toMatch(/emailSummaryValue:\s*\{[^}]*alignSelf: 'stretch'[^}]*textAlign: 'left'/);
    expect(code).toMatch(/<Text style=\{styles\.emailSummaryValue\}>\{user\?\.email\}<\/Text>/);
    expect(code).toMatch(/fontSize: 11, color: colors\.inkSoft, lineHeight: 15/);
    expect(code).toMatch(/Email changes require your current WeCooked password\. Google-only accounts cannot change email here\./);
    expect(code).not.toMatch(/Current email[\s\S]{0,250}user\?\.email[\s\S]{0,180}Accounts that sign in only/);
  });
});

describe('Security keeps the final password action clear of the iPhone home indicator and keyboard', () => {
  it('adds the live bottom safe-area inset to scroll content and adjusts the scroll viewport for the keyboard', () => {
    expect(raw).toMatch(/import \{ useSafeAreaInsets \} from 'react-native-safe-area-context'/);
    expect(code).toMatch(/const insets = useSafeAreaInsets\(\)/);
    expect(code).toMatch(/contentContainerStyle=\{\[styles\.scroll, \{ paddingBottom: insets\.bottom \+ spacing\.xxxl \}\]\}/);
    expect(code).toMatch(/automaticallyAdjustKeyboardInsets/);
    expect(code).toMatch(/keyboardShouldPersistTaps="handled"/);
    expect(code).toMatch(/title="Change Password"[\s\S]*?onPress=\{handleChangePassword\}/);
    expect(code).toMatch(/sectionAfterCard: \{ marginTop: spacing\.xxl \}/);
    expect(code).toMatch(/disabled=\{pwSaving\}[\s\S]*?style=\{\{ marginTop: spacing\.xxl \}\}/);
    expect(code).toMatch(/<Text style=\{\[styles\.groupTitle, \{ marginTop: spacing\.md \}\]\}>EMAIL VERIFICATION/);
  });
});

describe('Security navigation stays a plain stack destination', () => {
  it('goes back via navigation.goBack(), never resets/replaces into MainTabs', () => {
    expect(code).toMatch(/onBack=\{\(\) => navigation\.goBack\(\)\}/);
    expect(code).not.toMatch(/navigation\s*\.\s*replace\s*\(/);
    expect(code).not.toMatch(/navigation\s*\.\s*reset\s*\(/);
    expect(code).not.toMatch(/MainTabs/);
  });

  it('navigates nowhere else — this screen has no forward navigation targets', () => {
    const targets = [...code.matchAll(/navigation\.navigate\(\s*['"`]([^'"`]+)/g)].map((m) => m[1]);
    expect(targets).toEqual([]);
  });
});

describe('the Security route registration is unchanged', () => {
  const nav = fs.readFileSync(path.join(SRC, 'navigation/RootNavigator.js'), 'utf8');

  it('RootNavigator still registers SecurityScreen at the "Security" route name', () => {
    expect(nav).toMatch(/<Stack\.Screen name="Security" component=\{SecurityScreen\} \/>/);
  });

  it('AccountDetailScreen still hands off to Security for the real change-password flow', () => {
    const accountDetail = fs.readFileSync(path.join(SRC, 'screens/AccountDetailScreen.js'), 'utf8');
    expect(accountDetail).toMatch(/onRightActionPress=\{\(\) => navigation\.navigate\('Security'\)\}/);
  });
});

describe('ACCOUNT2 account mutations are owner, operation, and generation fenced', () => {
  it('captures owner and generation and rejects stale email/deactivation completions', () => {
    expect(code).toMatch(/const operation = \{ kind, ownerId: ownerRef\.current, generation: generationRef\.current \}/);
    expect(code).toMatch(/accountOperationRef\.current === operation/);
    expect(code).toMatch(/ownerRef\.current === operation\.ownerId/);
    expect(code).toMatch(/generationRef\.current === operation\.generation/);
    expect(code).toMatch(/beginAccountOperation\('email-change'\)/);
    expect(code).toMatch(/beginAccountOperation\('email-change-cancel'\)/);
    expect(code).toMatch(/beginAccountOperation\('deactivate'\)/);
  });

  it('uses server-authoritative refresh and AuthContext deactivation, never local identity writes', () => {
    expect(code).toMatch(/await refreshUser\(\)/);
    expect(code).toMatch(/await deactivate\(\{ currentPassword: deactivatePassword \}\)/);
    expect(code).not.toMatch(/setUser|setIsLoggedIn|AsyncStorage|SecureStore/);
  });
});

describe('ACCOUNT2 provider-only email-change copy', () => {
  it('does not claim a Google-only account can add a password in this release', () => {
    expect(code).toMatch(/Email changes require your current WeCooked password\. Google-only accounts cannot change email here\./);
    const messages = read('api/errorMessages.js');
    expect(messages).toMatch(/account has no WeCooked password/);
    expect(messages).not.toMatch(/Add a WeCooked password before changing/);
  });
});
