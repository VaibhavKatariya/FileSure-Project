import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CSV_HEADERS = [
  'company_number',
  'name',
  'old_name',
  'state',
  'incorporated',
  'status',
  'paid_up_capital_inr',
];
export const EXPECTED_RECORD_COUNT = 600;

const VALID_STATES = new Set([
  'Delhi',
  'Gujarat',
  'Karnataka',
  'Kerala',
  'Maharashtra',
  'Rajasthan',
  'Tamil Nadu',
  'Telangana',
  'Uttar Pradesh',
  'West Bengal',
]);

const VALID_STATUSES = new Set([
  'Active',
  'Amalgamated',
  'Strike Off',
  'Under Liquidation',
]);

export function parseCsv(text) {
  if (typeof text !== 'string') {
    throw new TypeError('CSV input must be a string');
  }

  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let afterQuote = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (inQuotes) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ',') {
        row.push(field);
        field = '';
        afterQuote = false;
      } else if (character === '\r' || character === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        afterQuote = false;
        if (character === '\r' && input[index + 1] === '\n') {
          index += 1;
        }
      } else {
        throw new Error(`Unexpected character after quoted CSV field at offset ${index}`);
      }
      continue;
    }

    if (character === '"') {
      if (field.length !== 0) {
        throw new Error(`Unexpected quote in unquoted CSV field at offset ${index}`);
      }
      inQuotes = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\r' || character === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (character === '\r' && input[index + 1] === '\n') {
        index += 1;
      }
    } else {
      field += character;
    }
  }

  if (inQuotes) {
    throw new Error('Unterminated quoted CSV field');
  }

  if (afterQuote || field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseCompanies(text, { expectedRowCount = EXPECTED_RECORD_COUNT } = {}) {
  const [headers, ...rows] = parseCsv(text);

  if (!headers || headers.length !== CSV_HEADERS.length ||
      headers.some((header, index) => header !== CSV_HEADERS[index])) {
    throw new Error(`CSV header must be: ${CSV_HEADERS.join(',')}`);
  }
  if (!Number.isInteger(expectedRowCount) || expectedRowCount < 0) {
    throw new TypeError('expectedRowCount must be a non-negative integer');
  }
  if (rows.length !== expectedRowCount) {
    throw new Error(`CSV must contain exactly ${expectedRowCount} company records; found ${rows.length}`);
  }

  const seenCompanyNumbers = new Set();
  return rows.map((row, index) => {
    const rowNumber = index + 2;
    if (row.length !== CSV_HEADERS.length) {
      throw new Error(`CSV row ${rowNumber} must contain ${CSV_HEADERS.length} fields`);
    }

    const [companyNumber, name, oldName, state, incorporated, status, capitalText] = row;
    if (!/^[A-Z0-9]{21}$/.test(companyNumber)) {
      throw new Error(`CSV row ${rowNumber} has an invalid 21-character company number`);
    }
    if (seenCompanyNumbers.has(companyNumber)) {
      throw new Error(`CSV row ${rowNumber} duplicates company number ${companyNumber}`);
    }
    seenCompanyNumbers.add(companyNumber);

    if (!name.trim()) {
      throw new Error(`CSV row ${rowNumber} has an empty company name`);
    }
    if (!VALID_STATES.has(state)) {
      throw new Error(`CSV row ${rowNumber} has an unknown state: ${state}`);
    }
    if (!isValidDate(incorporated)) {
      throw new Error(`CSV row ${rowNumber} has an invalid incorporation date: ${incorporated}`);
    }
    if (!VALID_STATUSES.has(status)) {
      throw new Error(`CSV row ${rowNumber} has an unknown status: ${status}`);
    }
    if (!/^\d+$/.test(capitalText)) {
      throw new Error(`CSV row ${rowNumber} has an invalid paid-up capital value`);
    }

    const capital = Number(capitalText);
    if (!Number.isSafeInteger(capital)) {
      throw new Error(`CSV row ${rowNumber} has a paid-up capital outside the safe integer range`);
    }

    return {
      company_number: companyNumber,
      name,
      old_name: oldName,
      state,
      incorporated,
      status,
      paid_up_capital_inr: capital,
    };
  });
}

async function buildData() {
  const root = dirname(fileURLToPath(import.meta.url));
  const inputPath = resolve(root, 'companies.csv');
  const outputPath = resolve(root, 'dist', 'companies.json');
  const publicDataPath = resolve(root, 'public', 'companies.json');
  const companies = parseCompanies(await readFile(inputPath, 'utf8'));

  const json = `${JSON.stringify(companies, null, 2)}\n`;
  await Promise.all([
    mkdir(dirname(outputPath), { recursive: true }),
    mkdir(dirname(publicDataPath), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(outputPath, json, 'utf8'),
    writeFile(publicDataPath, json, 'utf8'),
  ]);
  console.log(`Wrote ${companies.length} records to ${relative(root, outputPath)}`);
}

if (process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  buildData().catch((error) => {
    console.error(`build-data: ${error.message}`);
    process.exitCode = 1;
  });
}
