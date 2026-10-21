import test from 'node:test';
import assert from 'node:assert/strict';
import { attributionLines, editedByAnotherPerson, editedByBadge } from '../src/recipeAttribution.js';

const base = {
  createdBy: 'u1', createdByName: 'Maria', createdAt: '2026-10-01T00:00:00.000Z',
  updatedBy: 'u2', updatedByName: 'Juan', updatedAt: '2026-10-05T00:00:00.000Z',
  publishedBy: 'u2', publishedByName: 'Juan', publishedAt: '2026-10-05T00:00:00.000Z',
  publicationStatus: 'published',
};

test('attribution names the creator, last editor and publisher', () => {
  const lines = attributionLines(base);
  assert.deepEqual(lines.map((line) => line.key), ['created', 'edited', 'published']);
  assert.match(lines[0].text, /^Created by Maria/);
  assert.match(lines[1].text, /^Last edited by Juan/);
  assert.equal(lines[1].other, true);
  assert.match(lines[2].text, /^Published by Juan/);
});

test('someone else editing is flagged, the creator editing their own recipe is not', () => {
  assert.equal(editedByAnotherPerson(base), true);
  assert.equal(editedByBadge(base), 'Edited by Juan');
  const own = { ...base, updatedBy: 'u1', updatedByName: 'Maria' };
  assert.equal(editedByAnotherPerson(own), false);
  assert.equal(editedByBadge(own), null);
});

test('drafts do not claim a publisher and missing names fall back safely', () => {
  const draft = { ...base, publicationStatus: 'draft', publishedBy: null, publishedByName: null };
  assert.equal(attributionLines(draft).some((line) => line.key === 'published'), false);
  const gone = { ...base, createdByName: null, updatedByName: null };
  assert.match(attributionLines(gone)[0].text, /a former staff member/);
  assert.deepEqual(attributionLines(null), []);
  assert.deepEqual(attributionLines({}), []);
});
