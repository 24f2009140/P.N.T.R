const test = require('node:test');
const assert = require('node:assert/strict');
const CsvParser = require('../core/csv-parser.js');

test('parses standard CSV and detects email column', () => {
  const csv = [
    'Name,Email,Company,Designation,LinkedIn URL,Custom Tag',
    'John Doe,John.Doe@Example.com,Acme Corp,Engineer,https://linkedin.com/in/johndoe,Referral',
    'Jane Smith,jane@example.org,Beta Inc,Manager,,Warm'
  ].join('\n');

  const parsed = CsvParser.parseCsv(csv);
  assert.equal(parsed.detectedEmailColumn, 1);

  const built = CsvParser.buildContacts(parsed, parsed.detectedEmailColumn);
  assert.equal(built.contacts.length, 2);
  assert.equal(built.contacts[0].email, 'john.doe@example.com');
  assert.equal(built.contacts[0].name, 'John Doe');
  assert.equal(built.contacts[0].company, 'Acme Corp');
  assert.equal(built.contacts[0].designation, 'Engineer');
  assert.equal(built.contacts[0].linkedin, 'https://linkedin.com/in/johndoe');
  assert.equal(built.contacts[0].extra['Custom Tag'], 'Referral');
});

test('handles unusual headers, UTF-8 BOM, quoted commas, empty rows, and duplicates', () => {
  const csv = '\uFEFF' + [
    'Org,Contact Person,Reach Out At,Notes',
    '"Acme, LLC","José García",jose@acme.com,"Met at conf"',
    ',,,',
    '"Beta",Alice,JOSE@ACME.COM,"Duplicate"',
    '"Gamma",Bob,not-an-email,"Invalid"',
    '"Delta",Cara,,"Missing"'
  ].join('\r\n');

  const parsed = CsvParser.parseCsv(csv);
  // Fallback content-based email column detection
  assert.equal(parsed.detectedEmailColumn, 2);

  const built = CsvParser.buildContacts(parsed, parsed.detectedEmailColumn);
  assert.equal(built.contacts.length, 1);
  assert.equal(built.contacts[0].email, 'jose@acme.com');
  assert.equal(built.duplicates.length, 1);
  assert.equal(built.duplicates[0].email, 'jose@acme.com');
  assert.equal(built.invalidCount, 1);
  assert.equal(built.emptyEmailCount, 1);
});

test('allows manual column override', () => {
  const csv = [
    'Primary,Backup',
    'a@one.com,a@two.com',
    'b@one.com,b@two.com'
  ].join('\n');

  const parsed = CsvParser.parseCsv(csv);
  const built = CsvParser.buildContacts(parsed, 1);
  assert.deepEqual(
    built.contacts.map((c) => c.email),
    ['a@two.com', 'b@two.com']
  );
});
