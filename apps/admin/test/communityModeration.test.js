import test from 'node:test';
import assert from 'node:assert/strict';
import { removalReasonProblem } from '../src/communityModerationRules.js';

test('removal reasons follow the shared free-text rules', () => {
  assert.equal(removalReasonProblem(''), '');
  assert.equal(removalReasonProblem('Contains spam links.'), '');
  assert.equal(removalReasonProblem('Spam.\nRepeated three times.'), '');
  assert.match(removalReasonProblem('no'), /at least/);
  assert.ok(removalReasonProblem('!!!!!!!'));
  assert.ok(removalReasonProblem('Bad‮text here'));
  assert.match(removalReasonProblem('x'.repeat(501)), /500/);
});
