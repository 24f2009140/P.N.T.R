/**
 * PNTR Notes Manager
 * Helper utilities for personal contact notes keyed by normalized email.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PNTR = root.PNTR || {};
  root.PNTR.NotesManager = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function createNoteRecord(email, text, nowIso) {
    const normalized = normalizeEmail(email);
    if (!normalized) return null;
    return {
      email: normalized,
      text: typeof text === 'string' ? text : '',
      updatedAt: nowIso || new Date().toISOString()
    };
  }

  function hasNoteContent(record) {
    return Boolean(record && typeof record.text === 'string' && record.text.trim().length > 0);
  }

  return {
    normalizeEmail,
    createNoteRecord,
    hasNoteContent
  };
});
