const test = require('node:test');
const assert = require('node:assert/strict');
const QueueManager = require('../core/queue-manager.js');

test('manual navigation does not mark contacts as sent', () => {
  let list = QueueManager.createListRecord({
    name: 'outreach.csv',
    emails: ['a@example.com', 'b@example.com', 'c@example.com']
  });

  list = QueueManager.next(list);
  assert.equal(QueueManager.getStats(list).currentEmail, 'b@example.com');
  assert.equal(QueueManager.getStats(list).completedCount, 0);

  list = QueueManager.prev(list);
  assert.equal(QueueManager.getStats(list).currentEmail, 'a@example.com');
  assert.equal(QueueManager.getStats(list).completedCount, 0);
});

test('confirmSent advances sequentially and prevents duplicate progression', () => {
  let list = QueueManager.createListRecord({
    name: 'outreach.csv',
    emails: ['a@example.com', 'b@example.com', 'c@example.com']
  });

  const first = QueueManager.confirmSent(list, 'a@example.com', 'tok_1');
  assert.equal(first.advanced, true);
  assert.equal(first.duplicate, false);
  list = first.list;
  assert.equal(QueueManager.getStats(list).currentEmail, 'b@example.com');
  assert.equal(QueueManager.getStats(list).completedCount, 1);
  assert.equal(QueueManager.getStats(list).remainingCount, 2);

  // Duplicate event with same token must not advance
  const dup = QueueManager.confirmSent(list, 'b@example.com', 'tok_1');
  assert.equal(dup.advanced, false);
  assert.equal(dup.duplicate, true);
  assert.equal(QueueManager.getStats(dup.list).currentEmail, 'b@example.com');
});

test('skip, pause/resume, and exhaustion work properly', () => {
  let list = QueueManager.createListRecord({
    name: 'short.csv',
    emails: ['a@example.com', 'b@example.com']
  });

  list = QueueManager.setPaused(list, true);
  assert.equal(QueueManager.getStats(list).paused, true);

  list = QueueManager.setPaused(list, false);
  assert.equal(QueueManager.getStats(list).paused, false);

  list = QueueManager.skipCurrent(list);
  assert.equal(QueueManager.getStats(list).currentEmail, 'b@example.com');
  assert.equal(QueueManager.getStats(list).skippedCount, 1);
  assert.equal(QueueManager.getStats(list).remainingCount, 1);

  const res = QueueManager.confirmSent(list, 'b@example.com', 'tok_2');
  const stats = QueueManager.getStats(res.list);
  assert.equal(stats.exhausted, true);
  assert.equal(stats.remainingCount, 0);
  assert.equal(stats.completedCount, 1);
});
