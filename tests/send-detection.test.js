const test = require('node:test');
const assert = require('node:assert/strict');
const SendDetection = require('../core/send-detection.js');

test('confirms send once and ignores duplicate events', () => {
  const events = [];
  const tracker = SendDetection.createTracker({
    timeoutMs: 5000,
    onStateChange: (e) => events.push(e)
  });

  tracker.beginSendAttempt({ composeId: 'gmail_1', email: 'a@example.com', token: 't1' });
  const r1 = tracker.confirmSuccess('gmail-toast');
  const r2 = tracker.confirmSuccess('gmail-toast');

  assert.equal(r1.confirmed, true);
  assert.equal(r2.confirmed, false);
  assert.equal(events.filter((e) => e.status === 'confirmed').length, 1);
});

test('failure cancels progression', () => {
  const events = [];
  const tracker = SendDetection.createTracker({
    timeoutMs: 5000,
    onStateChange: (e) => events.push(e)
  });

  tracker.beginSendAttempt({ composeId: 'gmail_1', email: 'a@example.com', token: 't2' });
  tracker.markFailed('Network error');
  assert.equal(tracker.getPending(), null);
  assert.equal(events.some((e) => e.status === 'failed'), true);
  assert.equal(events.some((e) => e.status === 'confirmed'), false);
});

test('timeout emits uncertain state asking user to confirm', async () => {
  const events = [];
  const tracker = SendDetection.createTracker({
    timeoutMs: 40,
    onStateChange: (e) => events.push(e)
  });

  tracker.beginSendAttempt({ composeId: 'proton_1', email: 'b@example.com', token: 't3' });
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(events.some((e) => e.status === 'uncertain'), true);
  assert.equal(events.some((e) => e.status === 'confirmed'), false);
  tracker.cancel('done');
});
