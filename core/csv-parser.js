/**
 * PNTR CSV Parser
 * Pure, dependency-free UTF-8 RFC-4180-compatible CSV parser.
 * - Handles quoted fields, escaped quotes (""), CRLF/LF/CR, BOM
 * - Auto-detects email column across varied header names & ordering
 * - Allows manual email column override
 * - Validates emails, skips empty rows, detects duplicates within import
 * - Preserves all extra columns in `extra`
 * - Uses normalized lowercase email address as primary contact identifier
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.PNTR = root.PNTR || {};
  root.PNTR.CsvParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EMAIL_REGEX = /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]{2,}$/i;

  const EMAIL_HEADER_PATTERNS = [
    /^e[-_\s]?mail(\s*(addr(ess)?|id))?$/i,
    /^contact\s*e[-_\s]?mail$/i,
    /^work\s*e[-_\s]?mail$/i,
    /^personal\s*e[-_\s]?mail$/i,
    /^primary\s*e[-_\s]?mail$/i,
    /e[-_\s]?mail/i
  ];

  const KNOWN_FIELD_PATTERNS = {
    name: [/^(full\s*)?name$/i, /^contact\s*name$/i, /^person$/i],
    firstName: [/^first\s*name$/i, /^given\s*name$/i, /^fname$/i],
    lastName: [/^last\s*name$/i, /^surname$/i, /^family\s*name$/i, /^lname$/i],
    company: [/^company(\s*name)?$/i, /^org(anization)?$/i, /^employer$/i, /^institution$/i, /^university$/i],
    designation: [/^designation$/i, /^title$/i, /^job\s*title$/i, /^role$/i, /^position$/i],
    linkedin: [/^linkedin(\s*(url|profile|link))?$/i, /linkedin/i]
  };

  function stripBom(text) {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  /**
   * Parse raw CSV text into an array of string arrays.
   */
  function parseRows(rawText) {
    if (typeof rawText !== 'string') return [];
    const text = stripBom(rawText);
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];

      if (inQuotes) {
        if (ch === '"') {
          if (next === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r') {
        row.push(field.trim());
        field = '';
        if (next === '\n') i++;
        if (row.some((cell) => cell.length > 0)) {
          rows.push(row);
        }
        row = [];
      } else if (ch === '\n') {
        row.push(field.trim());
        field = '';
        if (row.some((cell) => cell.length > 0)) {
          rows.push(row);
        }
        row = [];
      } else {
        field += ch;
      }
    }

    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }

    return rows;
  }

  function isValidEmail(value) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 254) return false;
    return EMAIL_REGEX.test(trimmed);
  }

  function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
  }

  function detectEmailColumn(headers, dataRows) {
    if (!Array.isArray(headers) || headers.length === 0) return -1;

    // 1. Prefer header name match verified against data if possible
    for (const pattern of EMAIL_HEADER_PATTERNS) {
      const matches = [];
      for (let c = 0; c < headers.length; c++) {
        if (pattern.test(String(headers[c] || '').trim())) {
          matches.push(c);
        }
      }
      if (matches.length === 1) {
        return matches[0];
      }
      if (matches.length > 1) {
        // Pick the one with the most valid emails
        let bestIdx = matches[0];
        let bestCount = -1;
        for (const idx of matches) {
          const count = dataRows.reduce((acc, r) => acc + (isValidEmail(r[idx]) ? 1 : 0), 0);
          if (count > bestCount) {
            bestCount = count;
            bestIdx = idx;
          }
        }
        return bestIdx;
      }
    }

    // 2. Fallback: score each column by valid email ratio
    let bestIdx = -1;
    let bestCount = 0;
    for (let c = 0; c < headers.length; c++) {
      const count = dataRows.reduce((acc, r) => acc + (isValidEmail(r[c]) ? 1 : 0), 0);
      if (count > bestCount) {
        bestCount = count;
        bestIdx = c;
      }
    }
    return bestCount > 0 ? bestIdx : -1;
  }

  function findColumnIndex(headers, patterns) {
    for (const pattern of patterns) {
      const idx = headers.findIndex((h) => pattern.test(String(h || '').trim()));
      if (idx !== -1) return idx;
    }
    return -1;
  }

  function makeUniqueHeaders(rawHeaders) {
    const seen = new Map();
    return rawHeaders.map((h, i) => {
      const base = String(h || '').trim() || `Column ${i + 1}`;
      const count = seen.get(base) || 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base} (${count + 1})`;
    });
  }

  /**
   * Parse CSV text into headers + previewable rows + detected email column.
   */
  function parseCsv(rawText) {
    const allRows = parseRows(rawText);
    if (allRows.length === 0) {
      return {
        headers: [],
        rows: [],
        detectedEmailColumn: -1
      };
    }

    const headers = makeUniqueHeaders(allRows[0]);
    const rows = allRows.slice(1);
    const detectedEmailColumn = detectEmailColumn(headers, rows);

    return {
      headers,
      rows,
      detectedEmailColumn
    };
  }

  /**
   * Build normalized contact records from parsed CSV using a chosen email column index.
   * Returns valid contacts, duplicate emails, and invalid row count.
   */
  function buildContacts(parsed, emailColumnIndex) {
    const headers = parsed.headers || [];
    const rows = parsed.rows || [];
    const colIdx = typeof emailColumnIndex === 'number' ? emailColumnIndex : parsed.detectedEmailColumn;

    if (colIdx < 0 || colIdx >= headers.length) {
      return {
        contacts: [],
        duplicates: [],
        invalidCount: rows.length,
        emptyEmailCount: 0,
        emailColumnIndex: colIdx,
        emailColumnName: ''
      };
    }

    const nameIdx = findColumnIndex(headers, KNOWN_FIELD_PATTERNS.name);
    const firstNameIdx = findColumnIndex(headers, KNOWN_FIELD_PATTERNS.firstName);
    const lastNameIdx = findColumnIndex(headers, KNOWN_FIELD_PATTERNS.lastName);
    const companyIdx = findColumnIndex(headers, KNOWN_FIELD_PATTERNS.company);
    const designationIdx = findColumnIndex(headers, KNOWN_FIELD_PATTERNS.designation);
    const linkedinIdx = findColumnIndex(headers, KNOWN_FIELD_PATTERNS.linkedin);

    const seen = new Set();
    const contacts = [];
    const duplicates = [];
    let invalidCount = 0;
    let emptyEmailCount = 0;

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rawEmail = row[colIdx] != null ? String(row[colIdx]).trim() : '';

      if (!rawEmail) {
        emptyEmailCount++;
        continue;
      }

      if (!isValidEmail(rawEmail)) {
        invalidCount++;
        continue;
      }

      const email = normalizeEmail(rawEmail);
      if (seen.has(email)) {
        duplicates.push({ email, rowIndex: r + 2 });
        continue;
      }
      seen.add(email);

      let name = nameIdx >= 0 ? String(row[nameIdx] || '').trim() : '';
      if (!name && (firstNameIdx >= 0 || lastNameIdx >= 0)) {
        const parts = [
          firstNameIdx >= 0 ? String(row[firstNameIdx] || '').trim() : '',
          lastNameIdx >= 0 ? String(row[lastNameIdx] || '').trim() : ''
        ].filter(Boolean);
        name = parts.join(' ');
      }

      const extra = {};
      for (let c = 0; c < headers.length; c++) {
        if (c === colIdx) continue;
        const val = row[c] != null ? String(row[c]).trim() : '';
        if (val !== '') {
          extra[headers[c]] = val;
        }
      }

      contacts.push({
        email,
        name,
        company: companyIdx >= 0 ? String(row[companyIdx] || '').trim() : '',
        designation: designationIdx >= 0 ? String(row[designationIdx] || '').trim() : '',
        linkedin: linkedinIdx >= 0 ? String(row[linkedinIdx] || '').trim() : '',
        extra
      });
    }

    return {
      contacts,
      duplicates,
      invalidCount,
      emptyEmailCount,
      emailColumnIndex: colIdx,
      emailColumnName: headers[colIdx]
    };
  }

  return {
    parseRows,
    parseCsv,
    buildContacts,
    detectEmailColumn,
    isValidEmail,
    normalizeEmail
  };
});
