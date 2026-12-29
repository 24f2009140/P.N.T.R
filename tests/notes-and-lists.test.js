const test = require('node:test');
const assert = require('node:assert/strict');
const ContactManager = require('../core/contact-manager.js');
const NotesManager = require('../core/notes-manager.js');

test('merges contacts across imports preserving earlier metadata', () => {
  const first = ContactManager.mergeContact(
    null,
    { email: 'John@Example.com', name: 'John Doe', company: 'Acme', extra: { Source: 'LinkedIn' } },
    '2026-01-01T00:00:00Z'
  );
  const second = ContactManager.mergeContact(
    first,
    { email: 'john@example.com', designation: 'Staff Engineer', extra: { List: 'Batch 2' } },
    '2026-02-01T00:00:00Z'
  );

  assert.equal(second.email, 'john@example.com');
  assert.equal(second.name, 'John Doe');
  assert.equal(second.company, 'Acme');
  assert.equal(second.designation, 'Staff Engineer');
  assert.equal(second.extra.Source, 'LinkedIn');
  assert.equal(second.extra.List, 'Batch 2');
});

test('creates normalized note records', () => {
  const note = NotesManager.createNoteRecord('USER@Example.com', 'Met at summit', '2026-01-01T00:00:00Z');
  assert.equal(note.email, 'user@example.com');
  assert.equal(NotesManager.hasNoteContent(note), true);
  assert.equal(NotesManager.hasNoteContent(NotesManager.createNoteRecord('user@example.com', '   ')), false);
});
