import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const adminRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const auditCss = fs.readFileSync(path.join(adminRoot, 'src/styles/audit-logs.css'), 'utf8');
const server = await createServer({
  root: adminRoot,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
  ssr: { external: ['@wecooked/contracts'] },
});

let AdminNavigation;
let ModeratorWorkspace;
let AuditLogsView;
let EMPTY_AUDIT_FILTERS;
let validateAuditFilters;
let nextAuditCursorHistory;
let localDateTimeToIso;
let createAuditLogsState;
let auditLogsStateTransition;
let isAuditAuthorityLoss;
let applyAuditFiltersState;
let resetAuditFiltersState;
let api;
let ApiError;
let buildAuditLogQuery;
let listAuditLogs;
let validateAuditLogResponse;

try {
  ({ AdminNavigation, ModeratorWorkspace } = await server.ssrLoadModule('/src/App.jsx'));
  ({
    AuditLogsView,
    EMPTY_AUDIT_FILTERS,
    validateAuditFilters,
    nextAuditCursorHistory,
    localDateTimeToIso,
    createAuditLogsState,
    auditLogsStateTransition,
    isAuditAuthorityLoss,
    applyAuditFiltersState,
    resetAuditFiltersState,
  } = await server.ssrLoadModule('/src/AuditLogsTab.jsx'));
  ({ api, ApiError } = await server.ssrLoadModule('/src/apiClient.js'));
  ({
    buildAuditLogQuery,
    listAuditLogs,
    validateAuditLogResponse,
  } = await server.ssrLoadModule('/src/auditLogApi.js'));
} catch (error) {
  await server.close();
  throw error;
}

test.after(async () => {
  await server.close();
});

const noop = () => {};
const baseViewProps = {
  draft: { ...EMPTY_AUDIT_FILTERS },
  filterError: '',
  onDraftChange: noop,
  onApplyFilters: noop,
  onResetFilters: noop,
  items: [],
  pagination: null,
  loading: false,
  error: null,
  onRetry: noop,
  cursorIndex: 0,
  onPrevious: noop,
  onNext: noop,
};

function renderView(overrides = {}) {
  return renderToStaticMarkup(React.createElement(AuditLogsView, {
    ...baseViewProps,
    ...overrides,
  }));
}

const validRecord = Object.freeze({
  id: '507f1f77bcf86cd799439499',
  createdAt: '2026-09-24T01:02:03.000Z',
  eventType: 'admin.user.status_changed',
  actorUserId: '507f1f77bcf86cd799439401',
  actorRole: 'admin',
  targetType: 'user',
  targetId: '507f1f77bcf86cd799439402',
  outcome: 'success',
  reasonCode: null,
  metadata: Object.freeze({ fromStatus: 'active', toStatus: 'suspended' }),
});

function auditResponse(overrides = {}) {
  return {
    auditLogs: [validRecord],
    pagination: { limit: 20, hasMore: false, nextCursor: null },
    ...overrides,
  };
}

test('Admin navigation exposes Audit Logs while Moderator navigation excludes it', () => {
  const adminMarkup = renderToStaticMarkup(React.createElement(AdminNavigation, {
    tab: 'audit-logs',
    setTab: noop,
  }));
  assert.match(adminMarkup, /Audit logs/);
  assert.match(adminMarkup, /aria-current="page"/);

  const moderatorMarkup = renderToStaticMarkup(React.createElement(ModeratorWorkspace, {
    tab: 'moderator-home',
    setTab: noop,
    identity: { name: 'Moderator', email: 'moderator@example.test' },
    catalogPolicy: { canWriteCatalog: true, canUploadRecipeImage: true },
    onSignOut: noop,
    onAuthorityLost: noop,
  }));
  assert.doesNotMatch(moderatorMarkup, /Audit logs/i);
});

test('audit API uses the shared authenticated client and only approved query keys', async () => {
  const calls = [];
  const originalGet = api.get;
  api.get = async (...args) => {
    calls.push(args);
    return auditResponse({
      pagination: { limit: 20, hasMore: true, nextCursor: 'next.payload' },
    });
  };

  try {
    const result = await listAuditLogs({
      eventType: 'admin.user.status_changed',
      actorUserId: '507f1f77bcf86cd799439401',
      targetType: 'user',
      targetId: '507f1f77bcf86cd799439402',
      outcome: 'success',
      from: '2026-09-01T00:00:00.000Z',
      to: '2026-09-24T00:00:00.000Z',
      cursor: 'first.payload',
      limit: 20,
      search: 'unsupported',
      actorRole: 'admin',
    });

    assert.deepEqual(result, {
      auditLogs: [validRecord],
      pagination: { limit: 20, hasMore: true, nextCursor: 'next.payload' },
    });
    assert.deepEqual(calls, [[
      '/admin/audit-logs',
      {
        query: {
          eventType: 'admin.user.status_changed',
          actorUserId: '507f1f77bcf86cd799439401',
          targetType: 'user',
          targetId: '507f1f77bcf86cd799439402',
          outcome: 'success',
          from: '2026-09-01T00:00:00.000Z',
          to: '2026-09-24T00:00:00.000Z',
          cursor: 'first.payload',
          limit: 20,
        },
      },
    ]]);
  } finally {
    api.get = originalGet;
  }
});

test('audit response validation accepts complete records and legitimate empty results', () => {
  const populated = auditResponse();
  assert.equal(validateAuditLogResponse(populated), populated);

  const empty = {
    auditLogs: [],
    pagination: { limit: 20, hasMore: false, nextCursor: null },
  };
  assert.equal(validateAuditLogResponse(empty), empty);
  assert.equal(validateAuditLogResponse(populated).auditLogs[0].reasonCode, null);
});

test('audit response accepts the S1 v2 session fields while retaining strict cursor pagination', () => {
  const row = {
    ...validRecord,
    schemaVersion: 2,
    integrityStatus: 'verified',
    actorKind: 'verified_user',
    actorSessionId: '507f1f77bcf86cd799439403',
  };
  const response = auditResponse({ auditLogs: [row] });
  assert.equal(validateAuditLogResponse(response), response);
  assert.throws(() => validateAuditLogResponse({
    ...response,
    pagination: { limit: 20, hasMore: true, nextCursor: null },
  }), /Invalid audit log response/);
});

test('audit response validation rejects missing, null, and non-array auditLogs', () => {
  for (const malformed of [
    { pagination: { limit: 20, hasMore: false, nextCursor: null } },
    auditResponse({ auditLogs: null }),
    auditResponse({ auditLogs: {} }),
  ]) {
    assert.throws(() => validateAuditLogResponse(malformed), /Invalid audit log response/);
  }
});

test('audit response validation rejects malformed authoritative pagination', () => {
  for (const pagination of [
    null,
    { limit: 0, hasMore: false, nextCursor: null },
    { limit: 101, hasMore: false, nextCursor: null },
    { limit: 20, hasMore: true, nextCursor: null },
    { limit: 20, hasMore: false, nextCursor: 'invalid cursor' },
    { limit: 20, hasMore: false, nextCursor: null, total: 1 },
  ]) {
    assert.throws(
      () => validateAuditLogResponse(auditResponse({ pagination })),
      /Invalid audit log response/,
    );
  }
});

test('audit response validation rejects malformed individual records', () => {
  for (const record of [
    { ...validRecord, actorUserId: null },
    { ...validRecord, createdAt: 'not-a-timestamp' },
    { ...validRecord, eventType: 'admin.user.deleted' },
    { ...validRecord, reasonCode: '' },
    { ...validRecord, metadata: {} },
  ]) {
    assert.throws(
      () => validateAuditLogResponse(auditResponse({ auditLogs: [record] })),
      /Invalid audit log response/,
    );
  }
});

test('query construction omits empty and invalid pagination values', () => {
  assert.deepEqual(buildAuditLogQuery({ page: 1, cursor: 'bad cursor', limit: 'bad', eventType: '' }), {
    eventType: undefined,
    actorUserId: undefined,
    targetType: undefined,
    targetId: undefined,
    outcome: undefined,
    from: undefined,
    to: undefined,
    cursor: undefined,
    limit: undefined,
  });
});

test('filter validation checks identifiers and date ranges before requesting', () => {
  assert.match(validateAuditFilters({
    ...EMPTY_AUDIT_FILTERS,
    actorUserId: 'not-an-object-id',
  }).error, /Actor ID/);
  assert.match(validateAuditFilters({
    ...EMPTY_AUDIT_FILTERS,
    targetId: 'not-an-object-id',
  }).error, /Target ID/);
  assert.match(validateAuditFilters({
    ...EMPTY_AUDIT_FILTERS,
    from: '2026-09-24T12:00',
    to: '2026-09-23T12:00',
  }).error, /end date/);

  const valid = validateAuditFilters({
    ...EMPTY_AUDIT_FILTERS,
    eventType: 'admin.staff.moderator_approved',
    actorUserId: '507f1f77bcf86cd799439401',
    from: '2026-09-01T08:30',
  });
  assert.equal(valid.error, '');
  assert.equal(valid.filters.eventType, 'admin.staff.moderator_approved');
  assert.equal(valid.filters.actorUserId, '507f1f77bcf86cd799439401');
  assert.equal(valid.filters.from, new Date('2026-09-01T08:30').toISOString());
});

test('local datetime conversion rejects normalized calendar dates and preserves valid local time', () => {
  assert.equal(localDateTimeToIso('2026-09-24T08:30'), new Date(2026, 8, 24, 8, 30).toISOString());
  assert.equal(localDateTimeToIso('2024-02-29T12:34'), new Date(2024, 1, 29, 12, 34).toISOString());
  for (const invalid of [
    '2025-02-29T12:34',
    '2026-02-31T12:34',
    '2026-04-31T12:34',
    '2026-13-01T12:34',
    '2026-01-01T24:00',
  ]) {
    assert.equal(localDateTimeToIso(invalid), null, `expected ${invalid} rejected`);
  }
});

test('filter state transitions reset submitted and cleared filters to page one', () => {
  const applied = applyAuditFiltersState({
    ...EMPTY_AUDIT_FILTERS,
    outcome: 'success',
  });
  assert.equal(applied.filterError, '');
  assert.deepEqual(applied.filters, {
    eventType: undefined,
    actorUserId: undefined,
    targetType: undefined,
    targetId: undefined,
    outcome: 'success',
    from: undefined,
    to: undefined,
  });

  const reset = resetAuditFiltersState();
  assert.deepEqual(reset.filters, {});
  assert.deepEqual(reset.draft, EMPTY_AUDIT_FILTERS);
});

test('request transitions clear replacement data and ignore stale responses', () => {
  let state = {
    ...createAuditLogsState(),
    generation: 1,
    items: [validRecord],
    pagination: auditResponse().pagination,
    loading: false,
  };
  state = auditLogsStateTransition(state, { type: 'request-started', generation: 2 });
  assert.deepEqual(state.items, []);
  assert.equal(state.pagination, null);
  assert.equal(state.loading, true);

  const afterStale = auditLogsStateTransition(state, {
    type: 'request-succeeded',
    generation: 1,
    response: auditResponse(),
  });
  assert.equal(afterStale, state);

  const newest = auditResponse({
    auditLogs: [{ ...validRecord, id: '507f1f77bcf86cd799439498' }],
  });
  state = auditLogsStateTransition(state, {
    type: 'request-succeeded',
    generation: 2,
    response: newest,
  });
  assert.equal(state.items[0].id, '507f1f77bcf86cd799439498');
});

test('401 and 403 failures clear records and signal existing authority refresh behavior', () => {
  for (const status of [401, 403]) {
    const loaded = {
      ...createAuditLogsState(),
      generation: 1,
      items: [validRecord],
      pagination: auditResponse().pagination,
      loading: false,
    };
    const error = new ApiError('safe', { status });
    const failed = auditLogsStateTransition(loaded, {
      type: 'request-failed',
      generation: 1,
      error,
    });
    assert.deepEqual(failed.items, []);
    assert.equal(failed.pagination, null);
    assert.equal(failed.error.kind, status === 401 ? 'unauthorized' : 'forbidden');
    assert.equal(isAuditAuthorityLoss(error), true);
  }
});

test('malformed successful responses produce unavailable state, never an empty-history state', () => {
  let malformedError;
  try {
    validateAuditLogResponse(auditResponse({ auditLogs: null }));
  } catch (error) {
    malformedError = error;
  }
  const loading = auditLogsStateTransition(createAuditLogsState(), {
    type: 'request-started',
    generation: 1,
  });
  const failed = auditLogsStateTransition(loading, {
    type: 'request-failed',
    generation: 1,
    error: malformedError,
  });
  const markup = renderView(failed);
  assert.match(markup, /Audit Logs unavailable/);
  assert.doesNotMatch(markup, /No audit records found/);
});

test('cursor history rejects missing and repeated cursors and exposes no fabricated totals', () => {
  assert.deepEqual(nextAuditCursorHistory([null], 'first.payload'), [null, 'first.payload']);
  assert.equal(nextAuditCursorHistory([null, 'first.payload'], 'first.payload'), null);
  assert.equal(nextAuditCursorHistory([null], ''), null);

  const markup = renderView({
    items: [{
      id: 'log-1',
      createdAt: '2026-09-24T01:02:03.000Z',
      eventType: 'admin.user.status_changed',
      actorUserId: '507f1f77bcf86cd799439401',
      actorRole: 'admin',
      targetType: 'user',
      targetId: '507f1f77bcf86cd799439402',
      outcome: 'success',
      reasonCode: null,
    }],
    pagination: { limit: 20, hasMore: true, nextCursor: 'next.payload' },
  });
  assert.match(markup, /More results/);
  assert.match(markup, /Previous results/);
  assert.doesNotMatch(markup, /Page 1 of|total records/);
});

test('loading, empty, error, and access-denied states remain distinct', () => {
  const loading = renderView({ loading: true });
  assert.match(loading, /Loading audit records/);
  assert.match(loading, /type="submit"[^>]*disabled=""/);
  assert.match(renderView(), /No audit records found/);
  assert.match(renderView({
    error: { kind: 'error', message: 'Audit Logs could not be loaded. Please try again.' },
  }), /Try again/);
  const forbidden = renderView({
    error: { kind: 'forbidden', message: 'Your account does not have permission to view Audit Logs.' },
  });
  assert.match(forbidden, /Access denied/);
  assert.doesNotMatch(forbidden, /Try again/);
});

test('record rendering uses approved fields and never renders raw metadata', () => {
  const record = {
    id: '507f1f77bcf86cd799439499',
    createdAt: '2026-09-24T01:02:03.000Z',
    eventType: 'admin.user.status_changed',
    actorUserId: '507f1f77bcf86cd799439401',
    actorRole: 'admin',
    targetType: 'user',
    targetId: '507f1f77bcf86cd799439402',
    outcome: 'partial_failure',
    reasonCode: 'SESSION_REVOCATION_FAILED',
    metadata: {
      fromStatus: 'active',
      toStatus: 'suspended',
      password: 'never-render-this-password',
      token: 'never-render-this-token',
      requestBody: 'never-render-this-body',
    },
  };
  const markup = renderView({
    items: [record],
    pagination: { limit: 20, hasMore: false, nextCursor: null },
  });

  for (const expected of [
    'An admin',
    'suspended a user’s account',
    'Partly done',
    'Their other sessions could not all be ended.',
    'Technical details',
    record.eventType,
    record.actorUserId,
    record.targetId,
  ]) {
    assert.match(markup, new RegExp(expected.replaceAll('.', '\\.')));
  }
  for (const forbidden of [
    'never-render-this-password',
    'never-render-this-token',
    'never-render-this-body',
    'fromStatus',
    'toStatus',
    'sample@example.com',
    'Sample Admin',
  ]) {
    assert.doesNotMatch(markup, new RegExp(forbidden));
  }
});

test('audit log styling is scoped, responsive, dark-mode compatible, and token based', () => {
  assert.match(auditCss, /^\.wc-admin \.wc-audit/m);
  assert.match(auditCss, /@media \(max-width: 980px\)/);
  assert.match(auditCss, /@media \(max-width: 800px\)/);
  assert.match(auditCss, /@media \(max-width: 520px\)/);
  assert.match(auditCss, /var\(--surface\)/);
  assert.match(auditCss, /var\(--text-primary\)/);
  assert.doesNotMatch(auditCss, /#[0-9a-f]{3,8}/i);
  assert.doesNotMatch(auditCss, /^button\s*\{/m);
});

test('rows for events with no target or an anonymous actor render instead of crashing the viewer', () => {
  const base = { schemaVersion: 2, integrityStatus: 'verified', actorSessionId: null, metadata: {} };
  const markup = renderView({ items: [
    { ...base, id: '507f1f77bcf86cd799439501', createdAt: '2026-10-19T01:00:00.000Z', eventType: 'auth.login.failed',
      actorKind: 'anonymous', actorUserId: null, actorRole: null, targetType: null, targetId: null,
      outcome: 'denied', reasonCode: 'AUTH_REJECTED' },
    { ...base, id: '507f1f77bcf86cd799439502', createdAt: '2026-10-19T01:01:00.000Z', eventType: 'catalog.recipe.created',
      actorKind: 'verified_user', actorUserId: '507f1f77bcf86cd799439401', actorRole: 'moderator', targetType: 'recipe',
      targetId: '507f1f77bcf86cd799439403', outcome: 'success', reasonCode: null },
    { ...base, id: '507f1f77bcf86cd799439503', createdAt: '2026-10-19T01:02:00.000Z', eventType: 'security.authorization.denied',
      actorKind: 'verified_user', actorUserId: '507f1f77bcf86cd799439401', actorRole: 'user', targetType: null, targetId: null,
      outcome: 'denied', reasonCode: 'CAPABILITY_REQUIRED' },
  ], pagination: { limit: 20, hasMore: false, nextCursor: null } });
  assert.match(markup, /auth.login.failed/);
  assert.match(markup, /catalog.recipe.created/);
  assert.match(markup, /security.authorization.denied/);
  assert.match(markup, /Someone failed to sign in./);
  assert.match(markup, /A moderator<\/strong> created a recipe/);
  assert.match(markup, /tried something they are not allowed to do/);
});

test('rows read as plain sentences with names when the API supplies them', () => {
  const base = { schemaVersion: 2, integrityStatus: 'verified', actorSessionId: null, metadata: {}, reasonCode: null, outcome: 'success' };
  const markup = renderView({ items: [
    { ...base, id: '507f1f77bcf86cd799439601', createdAt: '2026-10-19T01:00:00.000Z', eventType: 'catalog.recipe.archived',
      actorKind: 'verified_user', actorUserId: '507f1f77bcf86cd799439401', actorRole: 'moderator', actorName: 'Maria Santos',
      targetType: 'recipe', targetId: '507f1f77bcf86cd799439403', targetName: 'Chicken Adobo' },
    { ...base, id: '507f1f77bcf86cd799439602', createdAt: '2026-10-19T01:01:00.000Z', eventType: 'admin.staff.application_approval_refused',
      actorKind: 'verified_user', actorUserId: '507f1f77bcf86cd799439401', actorRole: 'admin', actorName: 'Ana Reyes',
      targetType: 'moderator_application', targetId: '507f1f77bcf86cd799439404', targetName: 'Juan Cruz',
      outcome: 'failure', reasonCode: 'APPLICANT_EMAIL_UNVERIFIED' },
  ], pagination: { limit: 20, hasMore: false, nextCursor: null } });
  assert.match(markup, /Maria Santos<\/strong>/);
  assert.match(markup, /archived the recipe “Chicken Adobo”\./);
  assert.match(markup, /tried to approve Juan Cruz’s moderator application, but it was blocked\./);
  assert.match(markup, /The applicant has not verified their email\./);
  assert.match(markup, />Failed</);
});

test('every audit event the API can record has a plain sentence, filter label and category', async () => {
  const { describeRecord, eventLabel, eventCategory } = await server.ssrLoadModule('/src/auditDescribe.js');
  const { AUDIT_EVENT_TYPES } = await server.ssrLoadModule('/src/auditLogApi.js');
  for (const eventType of AUDIT_EVENT_TYPES) {
    const record = { eventType, actorKind: 'verified_user', actorUserId: 'a', actorRole: 'user', actorName: 'Sam',
      targetType: 'user', targetId: 'b', targetName: 'Alex', outcome: 'success', reasonCode: null, metadata: {} };
    const story = describeRecord(record);
    assert.ok(story.text, eventType);
    assert.doesNotMatch(story.text, /undefined|\[object/, eventType);
    assert.notEqual(eventLabel(eventType), eventType, eventType);
    assert.ok(eventCategory(eventType), eventType);
  }
});

test('friendly time says Today and Yesterday and falls back to a dated form', async () => {
  const { friendlyTime } = await server.ssrLoadModule('/src/auditDescribe.js');
  const now = new Date(2026, 9, 20, 15, 0);
  assert.match(friendlyTime(new Date(2026, 9, 20, 9, 5), now), /^Today, 9:05 AM$/);
  assert.match(friendlyTime(new Date(2026, 9, 19, 23, 30), now), /^Yesterday, 11:30 PM$/);
  assert.match(friendlyTime(new Date(2026, 9, 1, 8, 0), now), /^Oct 1, 2026, 8:00 AM$/);
  assert.equal(friendlyTime('not a date', now), 'Unavailable');
});

test('an empty page that still has more results keeps the pagination controls', () => {
  const markup = renderView({ items: [], pagination: { limit: 20, hasMore: true, nextCursor: 'abc.def' } });
  assert.doesNotMatch(markup, /No audit records found/);
  assert.match(markup, /More results/);
});
