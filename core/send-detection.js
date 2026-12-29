/**
 * PNTR Send Detection State Machine
 * Platform-independent state machine that prevents:
 * - advancing merely on Send button click
 * - duplicate progression from repeated DOM mutations
 * - advancing when compose closes without confirmation
 * - advancing on failed sends
 * If confirmation times out or is ambiguous, emits 'uncertain' so UI asks user.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PNTR = root.PNTR || {};
  root.PNTR.SendDetection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 12000;

  function createTracker(options) {
    const opts = options || {};
    const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
    const onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : function () {};

    let pending = null;
    let timer = null;
    const handledTokens = new Set();

    function clearTimer() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }

    function beginSendAttempt(meta) {
      clearTimer();
      const token = meta.token || `send_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      pending = {
        token,
        email: String(meta.email || '').trim().toLowerCase(),
        composeId: meta.composeId || null,
        startedAt: Date.now(),
        composeClosed: false,
        status: 'pending'
      };

      onStateChange({ status: 'pending', attempt: Object.assign({}, pending) });

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (pending && pending.token === token && pending.status === 'pending') {
            pending.status = 'uncertain';
            onStateChange({
              status: 'uncertain',
              reason: 'timeout',
              attempt: Object.assign({}, pending)
            });
          }
        }, timeoutMs);
      }

      return token;
    }

    function markComposeClosed(composeId) {
      if (!pending || pending.status !== 'pending') return;
      if (composeId && pending.composeId && pending.composeId !== composeId) return;
      pending.composeClosed = true;
    }

    function confirmSuccess(source) {
      if (!pending) return { confirmed: false, duplicate: false };
      if (pending.status === 'confirmed' || handledTokens.has(pending.token)) {
        return { confirmed: false, duplicate: true };
      }

      clearTimer();
      pending.status = 'confirmed';
      handledTokens.add(pending.token);
      const snapshot = Object.assign({}, pending, { source: source || 'toast' });
      onStateChange({ status: 'confirmed', attempt: snapshot });
      pending = null;
      return { confirmed: true, duplicate: false, attempt: snapshot };
    }

    function markFailed(reason) {
      if (!pending || pending.status === 'confirmed') return false;
      clearTimer();
      pending.status = 'failed';
      const snapshot = Object.assign({}, pending, { reason: reason || 'error' });
      onStateChange({ status: 'failed', reason: snapshot.reason, attempt: snapshot });
      pending = null;
      return true;
    }

    function cancel(reason) {
      if (!pending) return false;
      clearTimer();
      const snapshot = Object.assign({}, pending, { reason: reason || 'cancelled' });
      pending = null;
      onStateChange({ status: 'idle', reason: snapshot.reason, attempt: snapshot });
      return true;
    }

    function getPending() {
      return pending ? Object.assign({}, pending) : null;
    }

    return {
      beginSendAttempt,
      markComposeClosed,
      confirmSuccess,
      markFailed,
      cancel,
      getPending
    };
  }

  return {
    createTracker,
    DEFAULT_TIMEOUT_MS
  };
});
