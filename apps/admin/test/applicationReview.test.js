import test from 'node:test';
import assert from 'node:assert/strict';
import { describeAccountAge } from '../src/applicationReview.js';
import {
  MODERATOR_GUIDELINES,
  applicationPayload,
  staffRequests,
  validateApplicationDetails,
} from '../src/staffContracts.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');
const GOOD = 'I have cooked Filipino home food for ten years and keep a small recipe notebook.';

test('account age is plain language and informational only', () => {
  assert.equal(describeAccountAge('2026-10-20T08:00:00.000Z', NOW), 'Created today');
  assert.equal(describeAccountAge('2026-10-19T08:00:00.000Z', NOW), 'Created 1 day ago');
  assert.equal(describeAccountAge('2026-10-10T12:00:00.000Z', NOW), 'Created 10 days ago');
  assert.equal(describeAccountAge('2026-06-20T12:00:00.000Z', NOW), 'Created 4 months ago');
  assert.equal(describeAccountAge('2023-10-01T12:00:00.000Z', NOW), 'Created 3 years ago');
});

test('a missing or invalid creation date never throws', () => {
  assert.equal(describeAccountAge(undefined, NOW), 'Account age unknown');
  assert.equal(describeAccountAge(null, NOW), 'Account age unknown');
  assert.equal(describeAccountAge('not a date', NOW), 'Account age unknown');
});

test('application details validate with the shared rules', () => {
  assert.deepEqual(validateApplicationDetails({ statement: GOOD, guidelinesAccepted: true }), {
    statement: [], guidelines: [],
  });
  const bad = validateApplicationDetails({ statement: 'short https://x.io', guidelinesAccepted: false });
  assert.ok(bad.statement.length >= 2);
  assert.equal(bad.guidelines.length, 1);
});

test('the apply request sends only a normalised answer and the acceptance, nothing authority-bearing', () => {
  assert.deepEqual(applicationPayload({ statement: `  ${GOOD}  \r\n\r\n\r\n\r\nMore.  `, guidelinesAccepted: true }), {
    statement: `${GOOD}\n\nMore.`, guidelinesAccepted: true,
  });
  assert.deepEqual(applicationPayload({ statement: GOOD, guidelinesAccepted: 'yes' }).guidelinesAccepted, false);
  assert.deepEqual(staffRequests.apply({ statement: GOOD, guidelinesAccepted: true }), {
    method: 'POST',
    path: '/staff/moderator-applications',
    body: { statement: GOOD, guidelinesAccepted: true },
  });
});

test('the guidelines shown with the checkbox are present and non-empty', () => {
  assert.ok(MODERATOR_GUIDELINES.length >= 4);
  assert.ok(MODERATOR_GUIDELINES.every((item) => typeof item === 'string' && item.length > 10));
});
