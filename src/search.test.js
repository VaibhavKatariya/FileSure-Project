import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCompanies } from '../build-data.mjs';
import { normalizeName, tokenizeName } from './normalize.js';
import { searchCompanies } from './search.js';

const csvPath = fileURLToPath(new URL('../companies.csv', import.meta.url));
const companies = parseCompanies(await readFile(csvPath, 'utf8'));

function ids(query, filters) {
  return searchCompanies(companies, query, filters).results
    .map((result) => result.company.company_number);
}

test('1. Exact duplicate name returns the complete stable-ID cohort', () => {
  assert.deepEqual(ids('Manthan Logistics Private Limited'), [
    'U10578RJ2006PTC147813',
    'U16488TG1997PTC100685',
    'U36240MH2012PTC125756',
    'U41667KA1994PTC104110',
    'U98736TG2000PTC157129',
  ]);
});

test('2. Exact CIN is the unique top result', () => {
  const result = searchCompanies(companies, 'U91543WB1991PTC100411');
  assert.deepEqual(result.results.map((entry) => entry.company.company_number), ['U91543WB1991PTC100411']);
  assert.equal(result.results[0].reason, 'Exact company number');
});

test('3. Exact previous name is labeled as a previous-name match', () => {
  const result = searchCompanies(companies, 'Jaldhara Healthcare Limited');
  assert.deepEqual(result.results.map((entry) => entry.company.company_number), ['U71702UP2017PLC170144']);
  assert.equal(result.results[0].reason, 'Previous name');
});

test('4. Pvt Ltd alias finds the exact current-name cohort', () => {
  assert.deepEqual(ids('Manthan Logistics Pvt Ltd'), [
    'U10578RJ2006PTC147813',
    'U16488TG1997PTC100685',
    'U36240MH2012PTC125756',
    'U41667KA1994PTC104110',
    'U98736TG2000PTC157129',
  ]);
  assert.ok(ids('Manthan Logistics Pvt Ltd').every((id) =>
    searchCompanies(companies, 'Manthan Logistics Pvt Ltd').results
      .find((entry) => entry.company.company_number === id).tier === 3));
});

test('5. Missing parentheses still finds the punctuation-normalized exact name', () => {
  const result = searchCompanies(companies, 'Lotusfield Chemicals India Limited');
  assert.ok(result.results.some((entry) =>
    entry.company.company_number === 'U79601GJ1996PLC163431' && entry.tier === 3));
});

test('6. Compact query finds both Bluepeak legal forms without merging them', () => {
  assert.deepEqual(ids('BluepeakInfraIndia'), [
    'U20298TN2003PTC150690',
    'U26441RJ1988PLC100137',
  ]);
});

test('7. One-edit token fallback recovers the Manthan cohort', () => {
  const result = searchCompanies(companies, 'Manthn Logistics Private Limited');
  assert.deepEqual(result.results.map((entry) => entry.company.company_number), [
    'U10578RJ2006PTC147813',
    'U16488TG1997PTC100685',
    'U36240MH2012PTC125756',
    'U41667KA1994PTC104110',
    'U98736TG2000PTC157129',
  ]);
  assert.ok(result.results.every((entry) => entry.tier === 9 && entry.reason === 'Possible spelling match'));
});

test('8. Quillon Agro prefix returns all real current-name matches before old-name matches', () => {
  const result = searchCompanies(companies, 'Quillon Agro');
  const currentIds = result.results.filter((entry) => entry.field === 'name')
    .map((entry) => entry.company.company_number);
  assert.deepEqual(currentIds, [
    'U20733UP1987PTC136716',
    'U35784DL2016PTC130003',
    'U63545DL2023PTC158499',
    'U91543WB1991PTC100411',
  ]);
  assert.ok(result.results.findIndex((entry) => entry.company.company_number === 'U70390KA1988PTC163979') >
    result.results.findIndex((entry) => entry.field === 'name'));
});

test('9. Similar Girnar Infra names remain distinct prefix candidates', () => {
  const result = searchCompanies(companies, 'Girnar Infra');
  for (const id of [
    'U75355DL2019PLC103562',
    'U67470KL2012PTC111371',
    'U18004TN2023PTC141237',
  ]) {
    assert.ok(result.results.some((entry) => entry.company.company_number === id));
  }
  assert.ok(result.results.every((entry) => entry.tier === 5));
});

test('10. Current-name records rank ahead of an exact old-name collision', () => {
  const result = searchCompanies(companies, 'Udayan Healthcare Limited');
  assert.deepEqual(result.results.slice(0, 2).map((entry) => entry.company.company_number), [
    'U36867UP2001PLC136990',
    'U42279DL2015PLC104384',
  ]);
  assert.equal(result.results[2].company.company_number, 'U86586MH2014PLC102740');
  assert.equal(result.results[2].reason, 'Previous name');
});

test('11. State filter narrows the name matches', () => {
  assert.deepEqual(ids('Manthan Logistics', { states: ['Karnataka'] }), ['U41667KA1994PTC104110']);
});

test('12. Status filter removes the Under Liquidation old-name collision', () => {
  assert.deepEqual(ids('Udayan Healthcare Limited', { statuses: ['Active'] }), [
    'U36867UP2001PLC136990',
    'U42279DL2015PLC104384',
  ]);
});

test('13. Short typo query is not fuzzily corrected', () => {
  const result = searchCompanies(companies, 'Mna');
  assert.equal(result.state, 'short-query');
  assert.deepEqual(result.results, []);
});

test('14. Punctuation-only query is invalid, not treated as an empty search', () => {
  const result = searchCompanies(companies, '@@@!!!');
  assert.equal(result.state, 'invalid-query');
  assert.deepEqual(result.results, []);
});

test('15. Unsupported company query returns a no-results state', () => {
  const result = searchCompanies(companies, 'Qzxqvortex Holdings');
  assert.equal(result.state, 'no-results');
  assert.deepEqual(result.results, []);
});

test('16. India remains meaningful when it occurs in the query', () => {
  const result = searchCompanies(companies, 'Bluepeak Infra India Limited');
  assert.deepEqual(result.results.map((entry) => entry.company.company_number), ['U26441RJ1988PLC100137']);
  assert.ok(!result.results.some((entry) => entry.company.company_number === 'U20298TN2003PTC150690' && entry.tier === 3));
});

test('17. Private remains meaningful when it occurs in the query', () => {
  const result = searchCompanies(companies, 'Bluepeak Infra India Private Limited');
  assert.deepEqual(result.results.map((entry) => entry.company.company_number), ['U20298TN2003PTC150690']);
  assert.ok(!result.results.some((entry) => entry.company.company_number === 'U26441RJ1988PLC100137' && entry.tier === 3));
});

test('18. Punctuation normalization does not erase India or legal form', () => {
  const result = searchCompanies(companies, 'Girnar Infra India Limited');
  assert.ok(result.results.some((entry) =>
    entry.company.company_number === 'U75355DL2019PLC103562' && entry.tier === 3));
  assert.ok(!result.results.some((entry) =>
    ['U67470KL2012PTC111371', 'U18004TN2023PTC141237'].includes(entry.company.company_number) &&
    entry.tier === 3));
});

test('19. Current name outranks colliding previous name and both are identified', () => {
  const result = searchCompanies(companies, 'Harbourly Electricals Private Limited');
  assert.equal(result.results[0].company.company_number, 'U78609RJ2019PTC145210');
  assert.equal(result.results[0].reason, 'Exact current name');
  assert.ok(result.results.some((entry) =>
    entry.company.company_number === 'U16488TG1997PTC100685' &&
    entry.field === 'old_name' &&
    entry.reason === 'Previous name'));
});

test('20. Incorrect full CIN is never typo-corrected', () => {
  const result = searchCompanies(companies, 'U91543WB1991PTC100410');
  assert.equal(result.state, 'no-results');
  assert.deepEqual(result.results, []);
});

test('21. Partial CIN is a prefix result and is not labeled exact', () => {
  const result = searchCompanies(companies, 'U91543WB1991PTC10041');
  assert.deepEqual(result.results.map((entry) => entry.company.company_number), ['U91543WB1991PTC100411']);
  assert.equal(result.results[0].reason, 'Partial company number');
});

test('22. Filters that eliminate a browse query report a filtered empty state', () => {
  const result = searchCompanies(companies, '', { states: ['Atlantis'] });
  assert.equal(result.state, 'no-results-filtered');
  assert.equal(result.total, 0);
  assert.deepEqual(result.results, []);
});

test('blank query keeps selected filters and does not dump all records', () => {
  const result = searchCompanies(companies, '  ', { states: ['Delhi'] });
  assert.equal(result.state, 'results');
  assert.equal(result.total, 70);
  assert.equal(result.results.length, 20);
  assert.ok(result.results.every((entry) => entry.company.state === 'Delhi'));
});

test('very long input is rejected without silent truncation', () => {
  assert.equal(searchCompanies(companies, 'x'.repeat(129)).state, 'query-too-long');
});

test('normalization preserves LLP and does not rewrite ampersand as and', () => {
  assert.equal(normalizeName('Example LLP'), 'example llp');
  assert.equal(normalizeName('A & B Limited'), 'a b limited');
  assert.equal(normalizeName('A and B Limited'), 'a and b limited');
  assert.deepEqual(tokenizeName('Example LLP'), ['example', 'llp']);
});
