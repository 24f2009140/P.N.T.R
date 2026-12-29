/**
 * PNTR Queue Manager
 * Provider-independent sequential queue logic.
 * - Maintains one active list at a time
 * - Tracks current position, completed emails, skipped emails, paused state
 * - Manual navigation NEVER marks a contact as sent
 * - Only confirmed send events mark a contact as sent and advance
 * - Prevents accidental duplicate progression via sendToken / sent check
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PNTR = root.PNTR || {};
  root.PNTR.QueueManager = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function createListRecord(params) {
    const now = params.nowIso || new Date().toISOString();
    const emails = Array.isArray(params.emails)
      ? params.emails.map(normalizeEmail).filter(Boolean)
      : [];
    return {
      id: params.id || `list_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: params.name || 'contacts.csv',
      emails,
      emailColumnName: params.emailColumnName || '',
      position: 0,
      paused: false,
      skipped: [],
      sent: [],
      exhausted: emails.length === 0,
      lastSendToken: null,
      createdAt: now,
      updatedAt: now
    };
  }

  function getStats(list) {
    if (!list || !Array.isArray(list.emails)) {
      return {
        total: 0,
        position: 0,
        displayPosition: 0,
        currentEmail: null,
        completedCount: 0,
        skippedCount: 0,
        remainingCount: 0,
        exhausted: true,
        paused: false
      };
    }

    const total = list.emails.length;
    const sentSet = new Set((list.sent || []).map(normalizeEmail));
    const skippedSet = new Set((list.skipped || []).map(normalizeEmail));

    const completedCount = list.emails.filter((e) => sentSet.has(normalizeEmail(e))).length;
    const skippedCount = list.emails.filter(
      (e) => !sentSet.has(normalizeEmail(e)) && skippedSet.has(normalizeEmail(e))
    ).length;

    const remainingCount = Math.max(0, total - completedCount - skippedCount);
    const clampedPos = total === 0 ? 0 : Math.min(Math.max(0, list.position || 0), total - 1);
    const exhausted = total === 0 || Boolean(list.exhausted) || remainingCount === 0;
    const currentEmail = total > 0 && !exhausted ? normalizeEmail(list.emails[clampedPos]) : null;

    return {
      total,
      position: clampedPos,
      displayPosition: total === 0 ? 0 : clampedPos + 1,
      currentEmail,
      completedCount,
      skippedCount,
      remainingCount,
      exhausted,
      paused: Boolean(list.paused)
    };
  }

  function findNextUnsentIndex(list, fromIndex) {
    const sentSet = new Set((list.sent || []).map(normalizeEmail));
    const skippedSet = new Set((list.skipped || []).map(normalizeEmail));
    const emails = list.emails || [];

    for (let i = fromIndex; i < emails.length; i++) {
      const e = normalizeEmail(emails[i]);
      if (!sentSet.has(e) && !skippedSet.has(e)) {
        return i;
      }
    }
    for (let i = 0; i < Math.min(fromIndex, emails.length); i++) {
      const e = normalizeEmail(emails[i]);
      if (!sentSet.has(e) && !skippedSet.has(e)) {
        return i;
      }
    }
    return -1;
  }

  function next(list, nowIso) {
    const clone = Object.assign({}, list);
    if (!clone.emails || clone.emails.length === 0) {
      clone.exhausted = true;
      return clone;
    }
    if (clone.position < clone.emails.length - 1) {
      clone.position += 1;
      clone.exhausted = false;
    }
    clone.updatedAt = nowIso || new Date().toISOString();
    return clone;
  }

  function prev(list, nowIso) {
    const clone = Object.assign({}, list);
    if (!clone.emails || clone.emails.length === 0) {
      clone.exhausted = true;
      return clone;
    }
    if (clone.position > 0) {
      clone.position -= 1;
      clone.exhausted = false;
    }
    clone.updatedAt = nowIso || new Date().toISOString();
    return clone;
  }

  function skipCurrent(list, nowIso) {
    const clone = Object.assign({}, list);
    clone.skipped = Array.isArray(list.skipped) ? list.skipped.slice() : [];
    const stats = getStats(clone);
    if (stats.exhausted || !stats.currentEmail) return clone;

    const current = normalizeEmail(clone.emails[clone.position]);
    if (!clone.skipped.includes(current)) {
      clone.skipped.push(current);
    }

    const nextIdx = findNextUnsentIndex(clone, clone.position + 1);
    if (nextIdx === -1) {
      clone.exhausted = true;
    } else {
      clone.position = nextIdx;
      clone.exhausted = false;
    }
    clone.updatedAt = nowIso || new Date().toISOString();
    return clone;
  }

  function setPaused(list, paused, nowIso) {
    const clone = Object.assign({}, list);
    clone.paused = Boolean(paused);
    clone.updatedAt = nowIso || new Date().toISOString();
    return clone;
  }

  /**
   * Mark an email as confirmed sent and advance to next unsent contact.
   * Deduplicates repeated confirmations via `sendToken` and email check.
   */
  function confirmSent(list, email, sendToken, nowIso) {
    const clone = Object.assign({}, list);
    clone.sent = Array.isArray(list.sent) ? list.sent.slice() : [];
    clone.skipped = Array.isArray(list.skipped) ? list.skipped.slice() : [];

    const normalized = normalizeEmail(email);
    if (!normalized || !clone.emails || clone.emails.length === 0) {
      return { list: clone, advanced: false, duplicate: false };
    }

    // Prevent duplicate progression from repeated DOM events for the same send
    if (sendToken && clone.lastSendToken === sendToken) {
      return { list: clone, advanced: false, duplicate: true };
    }

    // If this email wasn't already recorded as sent in this list, add it
    const alreadySent = clone.sent.includes(normalized);
    if (!alreadySent) {
      clone.sent.push(normalized);
    }
    // If previously skipped and now actually sent, remove from skipped
    clone.skipped = clone.skipped.filter((e) => e !== normalized);
    if (sendToken) {
      clone.lastSendToken = sendToken;
    }

    const currentAtPos = normalizeEmail(clone.emails[clone.position]);
    if (currentAtPos === normalized) {
      const nextIdx = findNextUnsentIndex(clone, clone.position + 1);
      if (nextIdx === -1) {
        clone.exhausted = true;
      } else {
        clone.position = nextIdx;
        clone.exhausted = false;
      }
      clone.updatedAt = nowIso || new Date().toISOString();
      return { list: clone, advanced: true, duplicate: false };
    }

    // Sent email was in the list, maybe at another position, or manually changed
    const nextIdx = findNextUnsentIndex(clone, clone.position);
    if (nextIdx === -1) {
      clone.exhausted = true;
    }
    clone.updatedAt = nowIso || new Date().toISOString();
    return { list: clone, advanced: !alreadySent, duplicate: alreadySent };
  }

  return {
    createListRecord,
    getStats,
    findNextUnsentIndex,
    next,
    prev,
    skipCurrent,
    setPaused,
    confirmSent
  };
});
