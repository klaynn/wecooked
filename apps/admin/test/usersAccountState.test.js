import test from 'node:test';
import assert from 'node:assert/strict';
import {
  USER_STATUS_FILTERS, USER_ROLE_FILTERS, STATUS_LABELS, ROLE_LABELS, accountStateOf,
} from '../src/userOptions.js';

test('the Users filter offers Active, Suspended and Deactivated', () => {
  assert.deepEqual(USER_STATUS_FILTERS.map((option) => option.value), ['', 'active', 'suspended', 'deactivated']);
  assert.equal(STATUS_LABELS.deactivated, 'Deactivated');
});

test('the Users role filter includes Moderator', () => {
  assert.ok(USER_ROLE_FILTERS.some((option) => option.value === 'moderator'));
  assert.equal(ROLE_LABELS.moderator, 'Moderator');
});

test('an account shows the server-derived state and falls back to the stored status', () => {
  assert.equal(accountStateOf({ status: 'active', accountState: 'deactivated' }), 'deactivated');
  assert.equal(accountStateOf({ status: 'suspended', accountState: 'suspended' }), 'suspended');
  assert.equal(accountStateOf({ status: 'active' }), 'active');
  assert.equal(accountStateOf(null), undefined);
});
