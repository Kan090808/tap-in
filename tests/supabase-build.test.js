const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { buildDomain, output } = require('../scripts/build-supabase-domain.cjs');

test('the Supabase copy of the business rules matches gas/', () => {
  assert.ok(fs.readFileSync(output, 'utf8') === buildDomain(), 'Run: node scripts/build-supabase-domain.cjs');
});
