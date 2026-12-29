/**
 * PNTR Contact Manager
 * Merges contact records across imports while preserving existing metadata.
 * Primary identifier is always normalized lowercase email.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PNTR = root.PNTR || {};
  root.PNTR.ContactManager = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function mergeContact(existing, incoming, nowIso) {
    const email = normalizeEmail(incoming.email || (existing && existing.email));
    if (!email) return null;

    const ts = nowIso || new Date().toISOString();
    const base = existing || {
      email,
      name: '',
      company: '',
      designation: '',
      linkedin: '',
      extra: {},
      createdAt: ts,
      updatedAt: ts
    };

    const mergedExtra = Object.assign({}, base.extra || {});
    if (incoming.extra && typeof incoming.extra === 'object') {
      for (const [k, v] of Object.entries(incoming.extra)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          mergedExtra[k] = String(v).trim();
        }
      }
    }

    return {
      email,
      name: incoming.name || base.name || '',
      company: incoming.company || base.company || '',
      designation: incoming.designation || base.designation || '',
      linkedin: incoming.linkedin || base.linkedin || '',
      extra: mergedExtra,
      createdAt: base.createdAt || ts,
      updatedAt: ts
    };
  }

  function deduplicateEmails(emails) {
    const seen = new Set();
    const unique = [];
    for (const raw of emails || []) {
      const email = normalizeEmail(raw);
      if (email && !seen.has(email)) {
        seen.add(email);
        unique.push(email);
      }
    }
    return unique;
  }

  function formatDisplayName(contact) {
    if (!contact) return '';
    return contact.name || contact.email || '';
  }

  return {
    normalizeEmail,
    mergeContact,
    deduplicateEmails,
    formatDisplayName
  };
});
