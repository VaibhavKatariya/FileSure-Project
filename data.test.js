import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CSV_HEADERS, parseCompanies, parseCsv } from './build-data.mjs';

const csvPath = fileURLToPath(new URL('./companies.csv', import.meta.url));

function fixtureRow({
  companyNumber = 'U12345DL2024PTC123456',
  name = 'Example Company Private Limited',
  oldName = '',
  state = 'Delhi',
  incorporated = '2024-02-29',
  status = 'Active',
  capital = '100',
} = {}) {
  return [
    companyNumber,
    name,
    oldName,
    state,
    incorporated,
    status,
    capital,
  ].map((value) => {
    const escaped = String(value).replaceAll('"', '""');
    return /[",\r\n]/.test(escaped) ? `"${escaped}"` : escaped;
  }).join(',');
}

function fixtureCsv(...rows) {
  return [CSV_HEADERS.join(','), ...rows].join('\r\n');
}

function parseFixture(...rows) {
  return parseCompanies(fixtureCsv(...rows), { expectedRowCount: rows.length });
}

test('CSV parser handles BOM, quoted commas, escaped quotes, and CRLF', () => {
  const csv = `\uFEFF${fixtureCsv(fixtureRow({ name: 'Acme, "India" Private Limited' }))}`;
  const [company] = parseCompanies(csv, { expectedRowCount: 1 });

  assert.equal(company.name, 'Acme, "India" Private Limited');
  assert.equal(company.old_name, '');
});

test('source dataset validates and retains its audited identity counts', async () => {
  const companies = parseCompanies(await readFile(csvPath, 'utf8'));
  const nameCounts = new Map();
  const stateCounts = new Map();
  const statusCounts = new Map();

  for (const company of companies) {
    nameCounts.set(company.name, (nameCounts.get(company.name) ?? 0) + 1);
    stateCounts.set(company.state, (stateCounts.get(company.state) ?? 0) + 1);
    statusCounts.set(company.status, (statusCounts.get(company.status) ?? 0) + 1);
  }

  assert.equal(companies.length, 600);
  assert.equal(new Set(companies.map((company) => company.company_number)).size, 600);
  assert.equal(nameCounts.size, 424);
  assert.equal([...nameCounts.values()].filter((count) => count > 1).length, 132);
  assert.equal([...nameCounts.values()].filter((count) => count > 1).reduce((sum, count) => sum + count, 0), 308);
  assert.equal(companies.filter((company) => company.old_name !== '').length, 90);
  assert.deepEqual(Object.fromEntries([...stateCounts].sort(([a], [b]) => a.localeCompare(b))), {
    Delhi: 70,
    Gujarat: 67,
    Karnataka: 62,
    Kerala: 52,
    Maharashtra: 60,
    Rajasthan: 65,
    'Tamil Nadu': 52,
    Telangana: 45,
    'Uttar Pradesh': 70,
    'West Bengal': 57,
  });
  assert.deepEqual(Object.fromEntries([...statusCounts].sort(([a], [b]) => a.localeCompare(b))), {
    Active: 339,
    Amalgamated: 91,
    'Strike Off': 85,
    'Under Liquidation': 85,
  });
  assert.equal(typeof companies[0].paid_up_capital_inr, 'number');
});

test('parser preserves CSV field values and converts capital to an integer', () => {
  const [company] = parseFixture(fixtureRow({
    name: 'Example Company Private Limited',
    oldName: 'Former Name Pvt Ltd',
    capital: '14200000',
  }));

  assert.deepEqual(company, {
    company_number: 'U12345DL2024PTC123456',
    name: 'Example Company Private Limited',
    old_name: 'Former Name Pvt Ltd',
    state: 'Delhi',
    incorporated: '2024-02-29',
    status: 'Active',
    paid_up_capital_inr: 14200000,
  });
});

test('rejects a header that differs from the dataset schema', () => {
  assert.throws(() => parseCompanies('company_number,name\n'), /CSV header must be/);
});

test('rejects rows with a missing or extra field', () => {
  const validRow = fixtureRow();
  assert.throws(() => parseFixture(`${validRow},extra`), /row 2 must contain 7 fields/);
  assert.throws(() => parseFixture(validRow.split(',').slice(0, 6).join(',')), /row 2 must contain 7 fields/);
});

test('rejects duplicate or malformed company numbers', () => {
  const first = fixtureRow();
  const second = fixtureRow({ name: 'Another Company Limited' });
  assert.throws(() => parseFixture(first, second), /duplicates company number/);
  assert.throws(
    () => parseFixture(fixtureRow({ companyNumber: 'bad-id' })),
    /invalid 21-character company number/,
  );
});

test('rejects missing names, unknown states, and unknown statuses', () => {
  assert.throws(() => parseFixture(fixtureRow({ name: '   ' })), /empty company name/);
  assert.throws(() => parseFixture(fixtureRow({ state: 'Atlantis' })), /unknown state/);
  assert.throws(() => parseFixture(fixtureRow({ status: 'Unknown' })), /unknown status/);
});

test('rejects impossible dates and invalid capital values', () => {
  assert.throws(
    () => parseFixture(fixtureRow({ incorporated: '2023-02-29' })),
    /invalid incorporation date/,
  );
  assert.throws(
    () => parseFixture(fixtureRow({ capital: '-1' })),
    /invalid paid-up capital/,
  );
  assert.throws(
    () => parseFixture(fixtureRow({ capital: '1.5' })),
    /invalid paid-up capital/,
  );
});

test('rejects malformed quoting and empty datasets', () => {
  const malformedCsv = `${CSV_HEADERS.join(',')}\r\nU12345DL2024PTC123456,"broken,,Delhi,2024-02-29,Active,100`;
  assert.throws(() => parseCsv(malformedCsv), /Unterminated quoted CSV field/);
  assert.throws(() => parseCompanies(CSV_HEADERS.join(',')), /exactly 600 company records; found 0/);
});

test('rejects a dataset with any record count other than 600 by default', () => {
  assert.throws(
    () => parseCompanies(fixtureCsv(fixtureRow())),
    /exactly 600 company records; found 1/,
  );
});

test('rejects the real dataset if one record is missing', async () => {
  const rows = (await readFile(csvPath, 'utf8')).trimEnd().split(/\r?\n/);
  assert.equal(rows.length, 601);
  assert.throws(
    () => parseCompanies(rows.slice(0, -1).join('\n')),
    /exactly 600 company records; found 599/,
  );
});

test('checks duplicate CINs when the expected 600-row count is met', () => {
  const rows = Array.from({ length: 600 }, (_, index) =>
    fixtureRow({ companyNumber: `U${String(index).padStart(5, '0')}DL2024PTC123456` }));
  rows[599] = rows[0];
  assert.throws(
    () => parseCompanies(fixtureCsv(...rows)),
    /duplicates company number/,
  );
});

test('checks invalid date, negative and non-integer capital, and bad status at 600 rows', () => {
  const validRows = Array.from({ length: 600 }, (_, index) =>
    fixtureRow({ companyNumber: `U${String(index).padStart(5, '0')}DL2024PTC123456` }));

  for (const [invalidRow, expectedError] of [
    [fixtureRow({ companyNumber: 'U00000DL2024PTC123456', incorporated: '2023-02-29' }), /invalid incorporation date/],
    [fixtureRow({ companyNumber: 'U00000DL2024PTC123456', capital: '-1' }), /invalid paid-up capital/],
    [fixtureRow({ companyNumber: 'U00000DL2024PTC123456', capital: '1.2' }), /invalid paid-up capital/],
    [fixtureRow({ companyNumber: 'U00000DL2024PTC123456', status: 'Unknown' }), /unknown status/],
  ]) {
    const rows = [...validRows];
    rows[0] = invalidRow;
    assert.throws(() => parseCompanies(fixtureCsv(...rows)), expectedError);
  }
});

test('build-data CLI exits with failure for every requested validation error', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'filesure-build-data-'));
  await copyFile(new URL('./build-data.mjs', import.meta.url), join(directory, 'build-data.mjs'));
  context.after(() => rm(directory, { recursive: true, force: true }));

  const validRows = Array.from({ length: 600 }, (_, index) =>
    fixtureRow({ companyNumber: `U${String(index).padStart(5, '0')}DL2024PTC123456` }));
  const runBuild = async (rows, pattern) => {
    await writeFile(join(directory, 'companies.csv'), fixtureCsv(...rows), 'utf8');
    const result = spawnSync(process.execPath, [join(directory, 'build-data.mjs')], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, pattern);
  };

  await runBuild(validRows.slice(0, 599), /exactly 600 company records; found 599/);
  const duplicateRows = [...validRows];
  duplicateRows[1] = validRows[0];
  await runBuild(duplicateRows, /duplicates company number/);
  for (const [invalidRow, pattern] of [
    [fixtureRow({ companyNumber: validRows[0].split(',')[0], incorporated: '2023-02-29' }), /invalid incorporation date/],
    [fixtureRow({ companyNumber: validRows[0].split(',')[0], capital: '-1' }), /invalid paid-up capital/],
    [fixtureRow({ companyNumber: validRows[0].split(',')[0], capital: '1.2' }), /invalid paid-up capital/],
    [fixtureRow({ companyNumber: validRows[0].split(',')[0], status: 'Unknown' }), /unknown status/],
  ]) {
    const rows = [...validRows];
    rows[0] = invalidRow;
    await runBuild(rows, pattern);
  }
});
