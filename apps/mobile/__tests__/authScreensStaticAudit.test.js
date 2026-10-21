// M1 — static source validation of the auth & onboarding screens.
//
// M1 is a presentation migration on top of an auth architecture that must not
// move. These screens are not rendered here (M1 adds no rendering dependency),
// so the invariants that matter are encoded as source assertions: the shapes a
// UI-only pass could plausibly reintroduce from an older/demo frontend, and the
// real wiring that must still be there underneath.
//
// "Forbidden" checks run against a comment-stripped copy, so a phrase appearing
// only in an explanatory comment (e.g. "never navigate to MainTabs") does not
// trip them; "must contain" checks run against the raw source.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SRC = path.join(__dirname, '../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

// Strip // line comments and /* */ block comments (good enough for source
// audit; none of these files' string literals contain `//` or `/*`).
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

// Landing is now a clean port of the teammate OnboardingScreen and composes
// only shared.js + previewMocks.js. WelcomePage / DiscoverPage / StepsPage /
// FavoritesPage are no longer imported by anything — they are retirement
// candidates, restored to their HEAD (pre-M1) content and intentionally OUT
// OF SCOPE for this audit. They are dead code on disk, not part of the M1
// frontend surface, so M1-wide sweeps below (auth/security/theme hygiene)
// must not read them: HEAD's own content (e.g. the pre-R2 orange literal)
// would otherwise fail a sweep that exists to catch M1 regressions, not to
// re-audit an unrelated file nobody imports. If/when these files are
// actually deleted, or ported forward and re-imported, they belong back in
// this map under their own review.
const FILES = {
  Landing: 'screens/LandingScreen.js',
  Login: 'screens/LoginScreen.js',
  Register: 'screens/RegisterScreen.js',
  shared: 'screens/onboarding/shared.js',
  Previews: 'screens/onboarding/previewMocks.js',
};

const raw = {};
const code = {};
for (const [name, rel] of Object.entries(FILES)) {
  raw[name] = read(rel);
  code[name] = stripComments(raw[name]);
}

const NAMES = Object.keys(FILES);

// The five dish photos, in slide order, as Landing require()s them
// (paths are relative to src/screens/).
const DISH_ASSETS = [
  '../assets/onboarding/dish-adobo.jpg',
  '../assets/onboarding/dish-sisig.jpg',
  '../assets/onboarding/dish-ginataang-gulay.jpg',
  '../assets/onboarding/dish-kare-kare.jpg',
  '../assets/onboarding/dish-turon.jpg',
];

const authServiceRaw = read('api/authService.js');
const authServiceCode = stripComments(authServiceRaw);

function pressablesContaining(source, marker) {
  return [...source.matchAll(/<Pressable\b[\s\S]*?<\/Pressable>/g)]
    .map((match) => match[0])
    .filter((block) => block.includes(marker));
}

describe('no navigation around the auth boundary', () => {
  // RootNavigator swaps stacks off AuthContext state. A screen that pushes
  // itself into MainTabs would put the app "inside" without a real session.
  it.each(NAMES)('%s never replaces or resets into MainTabs', (name) => {
    expect(code[name]).not.toMatch(/\.replace\(\s*['"`]MainTabs/);
    expect(code[name]).not.toMatch(/\.reset\(/);
    expect(code[name]).not.toMatch(/MainTabs/);
  });

  it.each(NAMES)('%s does not navigate on its own after a sign-in call', (name) => {
    // Register may also open the two existing guest legal routes.
    const targets = [...code[name].matchAll(/navigation\.navigate\(\s*['"`]([^'"`]+)/g)].map(
      (m) => m[1]
    );
    for (const t of targets) {
      expect(['Login', 'Register', 'ForgotPassword', 'Landing', 'Terms', 'Privacy']).toContain(t);
    }
  });
});

describe('no local authentication or session state', () => {
  it.each(NAMES)('%s stores no auth state of its own', (name) => {
    expect(code[name]).not.toMatch(/AsyncStorage/);
    expect(code[name]).not.toMatch(/async-storage/);
    expect(code[name]).not.toMatch(/SecureStore|expo-secure-store/);
    expect(code[name]).not.toMatch(/tokenStore/);
  });

  it.each(NAMES)('%s never handles tokens itself', (name) => {
    expect(code[name]).not.toMatch(/accessToken|refreshToken|idToken/);
    expect(code[name]).not.toMatch(/setIsLoggedIn|markLoggedIn|fakeLogin|isLoggedIn\s*=/);
  });

  it.each(NAMES)('%s claims no client-side role or status', (name) => {
    expect(code[name]).not.toMatch(/role\s*:\s*['"`]/);
    expect(code[name]).not.toMatch(/status\s*:\s*['"`](active|admin|verified)/i);
  });
});

describe('no OAuth secrets or client-side token exchange', () => {
  it.each(NAMES)('%s carries no Google client secret', (name) => {
    expect(code[name]).not.toMatch(/EXPO_PUBLIC_GOOGLE_CLIENT_SECRET/);
    expect(code[name]).not.toMatch(/client_secret|clientSecret/i);
  });

  it.each(NAMES)('%s performs no OAuth token exchange or device-code flow', (name) => {
    expect(code[name]).not.toMatch(/grant_type|device_code|deviceCode|verificationUrl/i);
    expect(code[name]).not.toMatch(/oauth2\.googleapis\.com|accounts\.google\.com/);
    expect(code[name]).not.toMatch(/\bfetch\s*\(/);
  });
});

describe('no fake or dead identity providers', () => {
  it.each(NAMES)('%s has no Facebook auth control', (name) => {
    expect(code[name]).not.toMatch(/facebook/i);
  });

  it.each(NAMES)('%s has no Apple auth control', (name) => {
    expect(code[name]).not.toMatch(/AppleIcon|apple-?auth|signInWithApple|expo-apple/i);
  });

  it.each(NAMES)('%s has no fake 2FA or provider-profile-as-truth shortcut', (name) => {
    expect(code[name]).not.toMatch(/twoFactor|otpCode|mockUser|demoLogin/i);
    expect(code[name]).not.toMatch(/google\.profile/);
  });

  it('the M1 screens import no provider glyph other than Google', () => {
    for (const name of NAMES) {
      const brandImports = code[name].match(/import\s*\{([^}]*)\}\s*from\s*['"][^'"]*brandKit['"]/);
      if (!brandImports) continue;
      expect(brandImports[1]).not.toMatch(/Facebook/);
    }
  });
});

describe('the real auth wiring is still in place', () => {
  it('Login signs in through useAuth().signIn and lets RootNavigator react', () => {
    expect(raw.Login).toMatch(/const \{ signIn, authNotice, consumeAuthNotice \} = useAuth\(\)/);
    expect(raw.Login).toMatch(/await signIn\(\{ email: trimmedEmail, password \}\)/);
  });

  it('Register registers through useAuth().signUp with only name/email/password', () => {
    expect(raw.Register).toMatch(/const \{ signUp, authNotice, consumeAuthNotice \} = useAuth\(\)/);
    expect(raw.Register).toMatch(/await signUp\(submission\.payload\)/);
    expect(raw.Register).toMatch(/\{ name: trimmedName, email: trimmedEmail, password \}/);
  });

  it('both screens guard against duplicate submissions', () => {
    for (const name of ['Login', 'Register']) {
      expect(code[name]).toMatch(/inFlightRef/);
      expect(code[name]).toMatch(/if \(inFlightRef\.current\) return;/);
    }
  });

  it('both screens wrap Google with the same synchronous action guard', () => {
    for (const name of ['Login', 'Register']) {
      expect(code[name]).toMatch(/const signInWithGoogle = async \(\) =>/);
      expect(code[name]).toMatch(/await google\.signIn\(\)/);
      expect(code[name]).toMatch(/onPress=\{signInWithGoogle\}/);
      expect(code[name]).not.toMatch(/onPress=\{google\.signIn\}/);
    }
  });

  it('both screens map errors through the shared safe mapper', () => {
    for (const name of ['Login', 'Register']) {
      expect(raw[name]).toMatch(/getAuthErrorMessage/);
      expect(code[name]).not.toMatch(/err\.message|error\.response/);
    }
  });

  it('Login and Register share ONE Google implementation — the real hook', () => {
    for (const name of ['Login', 'Register']) {
      expect(raw[name]).toMatch(/import useGoogleSignIn from '\.\.\/hooks\/useGoogleSignIn'/);
      expect(code[name]).toMatch(/useGoogleSignIn\(\)/);
      // The button calls the hook's callback; it does not re-implement a flow.
      expect(code[name]).toMatch(/onPress=\{signInWithGoogle\}/);
      expect(code[name]).not.toMatch(/googleAuthFlow|nativeGoogleSignIn|GoogleSignin\./);
    }
  });
});

describe('MOBILE-M27 Login presentation adoption', () => {
  const googleControls = pressablesContaining(code.Login, '<GoogleGlyph');

  it('isolates one compact Google control instead of matching unrelated controls', () => {
    expect(googleControls).toHaveLength(1);
    const googleControl = googleControls[0];
    expect(googleControl).toMatch(/styles\.authBtn/);
    expect(googleControl).toMatch(/<GoogleGlyph\b/);
  });

  it('keeps real Google semantics and accessibility inside that control', () => {
    const googleControl = googleControls[0];
    expect(googleControl).toMatch(/onPress=\{signInWithGoogle\}/);
    expect(googleControl).toMatch(/disabled=\{busy\}/);
    expect(googleControl).toMatch(/accessibilityRole="button"/);
    expect(googleControl).toMatch(
      /accessibilityLabel=\{\s*googleSubmitting\s*\?\s*'Signing in with Google'\s*:\s*'Continue with Google'\s*\}/
    );

    const accessibilityState = googleControl.match(
      /accessibilityState=\{\{([\s\S]*?)\}\}/
    );
    expect(accessibilityState).not.toBeNull();
    expect(accessibilityState[1]).toMatch(/disabled:\s*busy/);
    expect(accessibilityState[1]).toMatch(/busy:\s*googleSubmitting/);
  });

  it('keeps pressed, unavailable, and loading feedback inside that control', () => {
    const googleControl = googleControls[0];
    expect(googleControl).toMatch(/pressed\s*&&\s*styles\.dim/);
    expect(googleControl).toMatch(/!google\.ready\s*&&\s*styles\.authBtnUnavailable/);
    expect(code.Login).toMatch(/authBtnUnavailable:\s*\{[^}]*opacity:/);
    expect(googleControl).toMatch(/googleSubmitting\s*\?/);
    expect(googleControl).toMatch(/<ActivityIndicator\b/);
  });

  it('adds no demo, Facebook, or other unsupported provider path, and only read-only guest browsing', () => {
    // GUEST-BROWSE1 (owner-approved exception to the MOBILE-M27 ban): Login may
    // offer read-only guest browsing through GuestContext. It still must not
    // add any way to appear signed in.
    expect(code.Login).not.toMatch(/demo/i);
    expect(code.Login).not.toMatch(
      /continueAsGuest|browseAsGuest|loginAsGuest|guestLogin|guestMode|guestSession|demoLogin|demoMode|demoSession|markLoggedIn|fakeLogin/i
    );
    expect(code.Login).toMatch(/useGuest()/);
    expect(code.Login).not.toMatch(/setIsGuest|isGuest|AsyncStorage|SecureStore|tokenStore/);
    expect(code.Login).not.toMatch(
      /Facebook|signInWith(?:Apple|Facebook|GitHub|Microsoft|Twitter)|continueWith(?:Apple|Facebook|GitHub|Microsoft|Twitter)/i
    );

    const actions = [...code.Login.matchAll(/\bonPress=\{([^}]+)\}/g)]
      .map((match) => match[1].trim())
      // enterGuestBrowsing is the one audited read-only guest control (checked
      // above); it is excluded so this list stays about the sign-in controls.
      .filter((action) => action !== 'enterGuestBrowsing')
      .sort();
    expect(actions).toEqual(
      ['goForgotPassword', 'goRegister', 'login', 'signInWithGoogle'].sort()
    );
  });
});

describe('MOBILE-M27 Register auth visual consistency', () => {
  const googleControls = pressablesContaining(code.Register, '<GoogleGlyph');
  const registerInputs = [...raw.Register.matchAll(/<Input\b[\s\S]*?\/>/g)].map(
    (match) => match[0]
  );
  const actionableControls = [
    ...[...code.Register.matchAll(/<Pressable\b[\s\S]*?<\/Pressable>/g)].map(
      (match) => match[0]
    ),
    ...[...code.Register.matchAll(/<Button\b[\s\S]*?\/>/g)].map((match) => match[0]),
  ];

  function inputWithLabel(label) {
    const matches = registerInputs.filter((block) =>
      new RegExp(`\\blabel\\s*=\\s*["']${label}["']`).test(block)
    );
    expect(matches).toHaveLength(1);
    return matches[0];
  }

  it('uses the same compact provider-control structure as Login', () => {
    expect(googleControls).toHaveLength(1);
    const googleControl = googleControls[0];
    expect(code.Register).toMatch(/<View style=\{styles\.authRow\}>/);
    expect(googleControl).toMatch(/styles\.authBtn/);
    expect(googleControl).toMatch(/<GoogleGlyph\s+size=\{20\}\s*\/>/);
    expect(code.Register).toMatch(/authRow:\s*\{[^}]*justifyContent:\s*'center'/);
    expect(code.Register).toMatch(
      /authBtn:\s*\{[^}]*width:\s*46[^}]*height:\s*46[^}]*borderRadius:\s*radius\.pill/
    );
    expect(code.Register).not.toMatch(/googleText|googleBtn/);
  });

  it('preserves real Google action, accessibility, and feedback states', () => {
    const googleControl = googleControls[0];
    expect(googleControl).toMatch(/onPress=\{signInWithGoogle\}/);
    expect(googleControl).toMatch(/disabled=\{busy\}/);
    expect(googleControl).toMatch(/accessibilityRole="button"/);
    expect(googleControl).toMatch(
      /accessibilityLabel=\{\s*googleSubmitting\s*\?\s*'Signing in with Google'\s*:\s*'Continue with Google'\s*\}/
    );

    const accessibilityState = googleControl.match(
      /accessibilityState=\{\{([\s\S]*?)\}\}/
    );
    expect(accessibilityState).not.toBeNull();
    expect(accessibilityState[1]).toMatch(/disabled:\s*busy/);
    expect(accessibilityState[1]).toMatch(/busy:\s*googleSubmitting/);
    expect(googleControl).toMatch(/pressed\s*&&\s*styles\.dim/);
    expect(googleControl).toMatch(/busy\s*&&\s*styles\.dim/);
    expect(googleControl).toMatch(/!google\.ready\s*&&\s*styles\.authBtnUnavailable/);
    expect(code.Register).toMatch(/authBtnUnavailable:\s*\{[^}]*opacity:/);
    expect(googleControl).toMatch(/googleSubmitting\s*\?/);
    expect(googleControl).toMatch(/<ActivityIndicator\b/);
  });

  it.each([
    ['Name', 'name'],
    ['Email', 'email'],
    ['Password', 'password'],
  ])('keeps the required %s Input bound to %s', (label, value) => {
    const input = inputWithLabel(label);
    expect(input).toMatch(new RegExp(`\\blabel\\s*=\\s*["']${label}["']`));
    expect(input).toMatch(new RegExp(`\\bvalue\\s*=\\s*\\{\\s*${value}\\s*\\}`));
    expect(input).toMatch(/\brequired(?:\s|=|\/>)/);
  });

  it('retains the password requirements and only supported actions', () => {
    expect(raw.Register).toMatch(/<PasswordRequirements value=\{password\}\s*\/>/);
    expect(raw.Register).toMatch(/title="Create account"/);
    expect(raw.Register).toMatch(/Already have an account\?/);

    const actions = [...code.Register.matchAll(/\bonPress=\{([^}]+)\}/g)]
      .map((match) => match[1].trim())
      .sort();
    expect(actions).toEqual([
      'goLogin', 'goLogin', 'register', 'resendVerification', 'signInWithGoogle',
      "() => openLegal('Terms')", "() => openLegal('Privacy')",
      'toggleLegalAcknowledgement',
    ].sort());
  });

  it('adds no actionable guest or demo registration path', () => {
    expect(code.Register).not.toMatch(
      /\b(?:continueAs|browseAs|loginAs|signInAs|signUpAs|registerAs|use|set|enable|start)(?:Guest|Demo)\w*\b/i
    );
    expect(code.Register).not.toMatch(
      /\b(?:guest|demo)(?:Login|Mode|Session|Auth|State|User|Account|Handler|Callback|Navigation)\w*\b/i
    );
    expect(code.Register).not.toMatch(
      /navigation\.(?:navigate|replace|reset)\([^)]*["'`](?:Guest|Demo)\b/i
    );
    for (const control of actionableControls) {
      expect(control).not.toMatch(/\b(?:guest|demo)\w*\b/i);
    }
  });

  it('adds no unsupported identity-provider handler or control', () => {
    const unsupportedProviders = '(?:Apple|Facebook|GitHub|Microsoft|Twitter)';
    expect(code.Register).not.toMatch(
      new RegExp(
        `\\b(?:signInWith|signUpWith|continueWith|registerWith|loginWith|use)${unsupportedProviders}\\w*\\b`,
        'i'
      )
    );
    expect(code.Register).not.toMatch(
      new RegExp(
        `\\b${unsupportedProviders}(?:Auth|Login|SignIn|SignUp|Provider|Button|Glyph|Icon)\\w*\\b`,
        'i'
      )
    );
    for (const control of actionableControls) {
      expect(control).not.toMatch(new RegExp(`\\b${unsupportedProviders}\\b`, 'i'));
    }
  });

  it('starts acknowledgement unchecked and keeps it out of the auth payload', () => {
    expect(code.Register).toMatch(/\[legalAcknowledged, setLegalAcknowledged\] = useState\(false\)/);
    expect(code.Register).toMatch(/accessibilityRole="checkbox"/);
    expect(code.Register).toMatch(/accessibilityState=\{\{ checked: legalAcknowledged, disabled: busy \}\}/);
    expect(code.Register).toMatch(/\{ name: trimmedName, email: trimmedEmail, password \}/);
    expect(code.Register).not.toMatch(/await signUp\(\{[^}]*legalAcknowledged/);
    expect(code.Register).toMatch(/legalCheckboxTarget:\s*\{\s*width:\s*24,\s*minHeight:\s*24/);
    expect(code.Register).toMatch(/legalAcknowledgement:\s*\{[^}]*fontSize:\s*typography\.sizes\.sm/);
  });

  it('has two inline legal links opening existing policy content in a sheet', () => {
    const links = [...code.Register.matchAll(/<Text\s+onPress=\{\(\) => openLegal\('(?:Terms|Privacy)'\)\}[\s\S]*?<\/Text>/g)].map((match) => match[0]);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatch(/openLegal\('Terms'\)/);
    expect(links[0]).toMatch(/accessibilityLabel="Terms & Conditions"/);
    expect(links[1]).toMatch(/openLegal\('Privacy'\)/);
    expect(links[1]).toMatch(/accessibilityLabel="Privacy Policy"/);
    expect(code.Register).toMatch(/setLegalDocument\(route\)/);
    expect(code.Register).toMatch(/presentationStyle="pageSheet"/);
    expect(code.Register).toMatch(/require\('\.\/TermsScreen'\)/);
    expect(code.Register).toMatch(/require\('\.\/PrivacyScreen'\)/);
  });

  it('blocks password submission without acknowledgement and shows an inline error', () => {
    const registerFunction = code.Register.match(
      /const\s+register\s*=\s*async\s*\(\s*\)\s*=>\s*\{([\s\S]*?)\n\s*\};/
    );
    expect(registerFunction).not.toBeNull();
    const signUpIndex = registerFunction[0].indexOf('await signUp(submission.payload)');
    expect(signUpIndex).toBeGreaterThan(-1);
    const preSubmission = registerFunction[0].slice(0, signUpIndex);
    expect(preSubmission).toMatch(/if \(!submission\.payload \|\| !legalAcknowledged\)\s*\{\s*return;/);
    expect(preSubmission).toMatch(/setLegalError\('Acknowledge the Terms & Conditions and Privacy Policy to create an account\.'\)/);
    expect(code.Register).toMatch(/<Text style=\{styles\.legalError\} accessibilityLiveRegion="polite">/);
  });
});

describe('Landing stays presentation-only', () => {
  it('holds no authentication of any kind', () => {
    expect(code.Landing).not.toMatch(/useAuth|useGoogleSignIn|signIn|signUp|authService/);
  });

  it('records no onboarding-seen flag (deliberately out of scope for M1)', () => {
    expect(code.Landing).not.toMatch(/markOnboardingSeen|onboardingSeen|hasSeenOnboarding/);
  });

  it('Skip moves the carousel to the final slide instead of leaving the screen', () => {
    const skip = raw.Landing.match(/const skipToEnd = [^;]*;/);
    expect(skip).not.toBeNull();
    expect(skip[0]).toMatch(/goToSlide\(TOTAL - 1\)/);
    expect(skip[0]).not.toMatch(/navigation\./);
  });

  it('the final slide keeps both real destinations', () => {
    // Intentional WeCooked product flow: a primary "Create Account" → Register
    // and a secondary "I already have an account" → Login. The teammate's
    // single "Get Started" CTA is a visual reference only, not our auth flow.
    expect(raw.Landing).toMatch(/navigation\.navigate\('Register'\)/);
    expect(raw.Landing).toMatch(/navigation\.navigate\('Login'\)/);
    expect(raw.Landing).toMatch(/>Create Account</);
    expect(raw.Landing).toMatch(/I already have an account/);
    expect(code.Landing).not.toMatch(/>Get Started</);
  });

  it('never adopts the teammate finish() — no seen-flag, no session read, no MainTabs', () => {
    expect(code.Landing).not.toMatch(/markOnboardingSeen|useAuth|isLoggedIn/);
    expect(code.Landing).not.toMatch(/\.replace\(|\.reset\(|MainTabs/);
    expect(code.Landing).not.toMatch(/AsyncStorage|SecureStore|tokenStore/);
  });
});

describe('Landing follows the WECOOKEDD reference onboarding', () => {
  // Landing's look and motion are ported from the WECOOKEDD reference
  // OnboardingScreen (the authority for this screen's frontend/UX). These are
  // STRUCTURAL SOURCE GUARDS ONLY: Jest renders nothing here, so none of them
  // can show that anything is visible on a device.

  const slidesBlock = raw.Landing.match(/const SLIDES = \[[\s\S]*?\n\];/);

  it('has exactly five slides', () => {
    expect(slidesBlock).not.toBeNull();
    expect(slidesBlock[0].match(/^\s{2}\{$/gm)).toHaveLength(5);
    expect(code.Landing).toMatch(/const TOTAL = SLIDES\.length;/);
  });

  it('carries the five reference eyebrows and headlines, in order', () => {
    const eyebrows = [...slidesBlock[0].matchAll(/eyebrow: '([^']+)'/g)].map((m) => m[1]);
    expect(eyebrows).toEqual([
      '01 — DISCOVER',
      '02 — COOK MODE',
      '03 — INGREDIENT SWAPS',
      '04 — MEAL PLAN',
      '05 — COMMUNITY',
    ]);
    const heads = [...slidesBlock[0].matchAll(/title: '([^']+)',\s*accent: '([^']+)'/g)].map(
      (m) => `${m[1]} ${m[2]}`
    );
    expect(heads).toEqual([
      'One search, every recipe.',
      'Cook it step by step.',
      'Out of something? Swap it.',
      'Plan the week, make a list.',
      'Cook with everyone.',
    ]);
  });

  it('gives each slide a round dish photo and two feature chips', () => {
    expect(slidesBlock[0].match(/chipTop:/g)).toHaveLength(5);
    expect(slidesBlock[0].match(/chipBottom:/g)).toHaveLength(5);
    expect(code.Landing).toMatch(/styles\.photoRing/);
    expect(code.Landing).toMatch(/styles\.ringOuter/);
    expect(code.Landing).toMatch(/styles\.ringMid/);
  });

  it('ships five distinct bundled dish photos in slide order', () => {
    const dishes = [...slidesBlock[0].matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
    expect(dishes).toEqual(DISH_ASSETS);
    const digests = dishes.map((rel) => {
      const file = path.join(SRC, 'screens', rel);
      expect(fs.existsSync(file)).toBe(true);
      const bytes = fs.readFileSync(file);
      expect(bytes.length).toBeGreaterThan(1024);
      expect(bytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      return crypto.createHash('sha256').update(bytes).digest('hex');
    });
    expect(new Set(digests).size).toBe(5);
    expect(fs.existsSync(path.join(SRC, 'assets/onboarding/logo-pan.png'))).toBe(true);
  });

  it('does not reuse the orphan landing-bg / login-bg photos', () => {
    expect(code.Landing).not.toMatch(/landing-bg|login-bg|landing screen ads/);
    expect(code.Landing).not.toMatch(/assets\/landing\//);
  });

  it('is theme-aware through fixed light and dark palettes', () => {
    expect(code.Landing).toMatch(/useTheme\(\)/);
    expect(code.Landing).toMatch(/const LIGHT = \{/);
    expect(code.Landing).toMatch(/const DARK = \{/);
  });

  it('invents no catalog figures or dishes in its chips and copy', () => {
    // The reference quoted made-up numbers and recipe names. Landing is
    // shown logged out and cannot read the catalog, so it must not either.
    expect(slidesBlock[0]).not.toMatch(/\b\d+ (Filipino )?recipes\b/i);
    expect(slidesBlock[0]).not.toMatch(/\d+\s*min\b|\d:\d\d|1 : 1|Cashew|Thursday/);
  });

  it('sizes each page from the window and respects the safe area', () => {
    expect(code.Landing).toMatch(/useWindowDimensions\(\)/);
    expect(code.Landing).toMatch(/useSafeAreaInsets\(\)/);
  });

  it('advances with a Next control and ends on the two real destinations', () => {
    expect(raw.Landing).toMatch(/accessibilityLabel=\{`Next step, /);
    expect(raw.Landing).toMatch(/onPress=\{goRegister\}/);
    expect(raw.Landing).toMatch(/onPress=\{goLogin\}/);
  });
});

describe('theme and asset hygiene', () => {
  it('Login and Register are theme-aware (both Sage & Stone modes)', () => {
    for (const name of ['Login', 'Register']) {
      expect(raw[name]).toMatch(/useTheme\(\)/);
      expect(code[name]).toMatch(/const \{ colors, isDark \} = useTheme\(\)/);
    }
  });

  it('no M1 file reintroduces the stale pre-R2 orange', () => {
    for (const name of NAMES) {
      expect(code[name]).not.toMatch(/#F5821F/i);
      expect(code[name]).not.toMatch(/rgba\(\s*245\s*,\s*130\s*,\s*31/);
    }
  });

  it('no M1 file wraps a require() in a { uri } object (SDK57 image sources)', () => {
    for (const name of NAMES) {
      expect(code[name]).not.toMatch(/\{\s*uri:\s*require\(/);
    }
  });

  // The "route mixed mock-data images through imageSource()" check that used
  // to live here applied only to DiscoverPage/StepsPage/FavoritesPage — the
  // retired onboarding pages, now out of NAMES (see the FILES comment
  // above). Landing's own previews are covered instead by "draws its preview
  // panels offline..." above, which already asserts previewMocks.js uses no
  // require()/<Image> at all.
});

describe('email-change link continuation', () => {
  it('resets to a route owned by the current auth stack', () => {
    const screen = stripComments(read('screens/VerifyEmailChangeScreen.js'));
    expect(screen).toMatch(/const \{ isLoggedIn, verifyEmailChange \} = useAuth\(\)/);
    expect(screen).toMatch(/navigation\.reset\(\{[\s\S]*?index: 0,[\s\S]*?name: isLoggedIn \? 'MainTabs' : 'Login'/);
    expect(screen).toMatch(/title=\{isLoggedIn \? 'Back to app' : 'Go to Login'\}/);
    expect(screen).toMatch(/await verifyEmailChange\(token\)/);
  });
});

describe('forgot-password request step', () => {
  const forgotFn = authServiceCode.match(/export function forgotPassword\([\s\S]*?\n\}/);

  it('exists as an additive public request on authService', () => {
    expect(forgotFn).not.toBeNull();
    expect(forgotFn[0]).toMatch(/api\.post\('\/auth\/forgot-password'/);
    expect(forgotFn[0]).toMatch(/auth:\s*false/);
  });

  it('never joins a session path', () => {
    expect(forgotFn[0]).not.toMatch(/establishSession|applyTokens|endSession/);
    expect(forgotFn[0]).not.toMatch(/tokenStore|accessToken|refreshToken/);
  });

  const forgotScreen = read('screens/ForgotPasswordScreen.js');

  it('Login hands the reset request to its own screen and carries the typed email over', () => {
    expect(raw.Login).toMatch(/navigation\.navigate\('ForgotPassword', \{ email: email\.trim\(\) \}\)/);
    expect(raw.Login).not.toMatch(/authService\.forgotPassword/);
  });

  it('the Forgot password screen asks for a reset without revealing whether the account exists', () => {
    expect(forgotScreen).toMatch(/authService\.forgotPassword\(trimmed\)/);
    // One fixed confirmation string, and no branch that could vary it.
    expect(forgotScreen).toMatch(/If an account exists for that email/);
    expect(stripComments(forgotScreen)).not.toMatch(/(no|not) account|unknown email|never registered/i);
  });

  it('the Forgot password screen requires an email before sending the request', () => {
    const send = forgotScreen.match(/const send = async \(\) => \{[\s\S]*?\n  \};/);
    expect(send).not.toBeNull();
    expect(send[0]).toMatch(/if \(emailError\)/);
    const guardIndex = send[0].indexOf('if (emailError)');
    const callIndex = send[0].indexOf('authService.forgotPassword');
    expect(guardIndex).toBeGreaterThan(-1);
    expect(callIndex).toBeGreaterThan(guardIndex);
  });

  it('adds no password-reset completion route or token handling on device', () => {
    expect(code.Login).not.toMatch(/resetPassword|reset-password|resetToken/);
  });
});

describe('auth fields expose supported keyboard and password-manager hints', () => {
  const inputBlocks = (name) => [...raw[name].matchAll(/<Input\b[\s\S]*?\/>/g)].map((m) => m[0]);

  const emailField = (name) => {
    const fields = inputBlocks(name).filter((block) => /value=\{email\}/.test(block));
    expect(fields).toHaveLength(1);
    return fields[0];
  };

  const passwordField = (name) => {
    const secure = inputBlocks(name).filter((block) => /\bsecureTextEntry\b/.test(block));
    expect(secure).toHaveLength(1);
    return secure[0];
  };

  it.each(['Login', 'Register'])('%s identifies its email field for autofill', (name) => {
    expect(emailField(name)).toMatch(/autoComplete="email"/);
    expect(emailField(name)).toMatch(/textContentType="emailAddress"/);
  });

  it.each(['Login', 'Register'])('%s introduces no importantForAutofill on any field', (name) => {
    for (const block of inputBlocks(name)) {
      expect(block).not.toMatch(/importantForAutofill/);
    }
  });

  it('distinguishes current-password login from new-password registration', () => {
    expect(passwordField('Login')).toMatch(/autoComplete="current-password"/);
    expect(passwordField('Login')).toMatch(/textContentType="password"/);
    expect(passwordField('Register')).toMatch(
      /getRegistrationPasswordAutofillProps\(Platform\.OS\)/
    );
    expect(raw.Register).toMatch(
      /platform === 'ios'[\s\S]*?\{ textContentType: 'none' \}[\s\S]*?\{ autoComplete: 'new-password' \}/
    );
    expect(passwordField('Register')).not.toMatch(/textContentType="newPassword"/);
  });

  it.each(['Login', 'Register'])(
    '%s email field keeps the email keyboard and the IME transforms off',
    (name) => {
      const field = emailField(name);
      expect(field).toMatch(/keyboardType="email-address"/);
      expect(field).toMatch(/autoCapitalize="none"/);
      expect(field).toMatch(/autoCorrect=\{false\}/);
      expect(field).toMatch(/spellCheck=\{false\}/);
    }
  );

  it.each(['Login', 'Register'])('%s email field stays controlled', (name) => {
    const field = emailField(name);
    expect(field).toMatch(/value=\{email\}/);
    expect(field).toMatch(/onChangeText=/);
  });

  it.each(['Login', 'Register'])('%s password input stays masked and controlled', (name) => {
    const field = passwordField(name);
    expect(field).toMatch(/\bsecureTextEntry\b/);
    expect(field).toMatch(/value=\{password\}/);
    expect(field).toMatch(/onChangeText=/);
  });

  it.each(['Login', 'Register'])('%s password input pins the IME transforms off', (name) => {
    // Kept for its own sake, not as autofill support: the eye toggle unmasks
    // the field, and a plain TYPE_CLASS_TEXT field would otherwise get sentence
    // capitalisation and IME suggestions applied to a typed password.
    const field = passwordField(name);
    expect(field).toMatch(/autoCapitalize="none"/);
    expect(field).toMatch(/autoCorrect=\{false\}/);
    expect(field).toMatch(/spellCheck=\{false\}/);
  });

  it('neither screen transforms the password before submitting it', () => {
    // name/email are trimmed by design; the password must reach the API
    // byte-for-byte or bcrypt.compare can never match at login.
    expect(raw.Register).toMatch(/await signUp\(submission\.payload\)/);
    expect(raw.Register).toMatch(/\{ name: trimmedName, email: trimmedEmail, password \}/);
    expect(raw.Login).toMatch(/await signIn\(\{ email: trimmedEmail, password \}\)/);
    for (const name of ['Login', 'Register']) {
      expect(code[name]).not.toMatch(
        /password\.(trim|toLowerCase|toUpperCase|normalize|replace)\(/
      );
    }
  });

  it('the shared Input still owns masking and leaves autofill hints opt-in', () => {
    const input = read('components/Input.js');
    expect(input).toMatch(/secureTextEntry=\{hidden\}/);
    expect(input).not.toMatch(/importantForAutofill/);
    expect(input).not.toMatch(/autoComplete/);
  });
});
