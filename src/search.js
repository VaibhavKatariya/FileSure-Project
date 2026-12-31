import {
  compactName,
  isLegalSuffixToken,
  normalizeCompanyNumber,
  normalizeName,
  tokenizeName,
} from './normalize.js';

const COMPANY_NUMBER_QUERY = /^[A-Z0-9 -]+$/i;
const MIN_PARTIAL_NUMBER_LENGTH = 8;
const MIN_COMPACT_QUERY_LENGTH = 8;
const MIN_FUZZY_QUERY_LENGTH = 5;
const DEFAULT_BROWSE_LIMIT = 20;

function editDistanceAtMostOne(left, right) {
  if (left === right) {
    return true;
  }
  if (Math.abs(left.length - right.length) > 1) {
    return false;
  }

  let leftIndex = 0;
  let rightIndex = 0;
  let edits = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      leftIndex += 1;
      rightIndex += 1;
      continue;
    }

    edits += 1;
    if (edits > 1) {
      return false;
    }
    if (left.length === right.length) {
      if (left[leftIndex + 1] === right[rightIndex] &&
          left[leftIndex] === right[rightIndex + 1]) {
        leftIndex += 2;
        rightIndex += 2;
      } else {
        leftIndex += 1;
        rightIndex += 1;
      }
    } else if (left.length > right.length) {
      leftIndex += 1;
    } else {
      rightIndex += 1;
    }
  }

  if (leftIndex < left.length || rightIndex < right.length) {
    edits += 1;
  }
  return edits <= 1;
}

function matchingTokenCount(queryTokens, candidateTokens, fuzzy) {
  const used = new Set();
  let fuzzyEdits = 0;

  for (const token of queryTokens) {
    let matchIndex = candidateTokens.findIndex((candidate, index) =>
      !used.has(index) && candidate === token);
    if (matchIndex === -1 && fuzzy && !isLegalSuffixToken(token) &&
        token.length >= MIN_FUZZY_QUERY_LENGTH) {
      matchIndex = candidateTokens.findIndex((candidate, index) =>
        !used.has(index) &&
        !isLegalSuffixToken(candidate) &&
        candidate.length >= MIN_FUZZY_QUERY_LENGTH &&
        editDistanceAtMostOne(token, candidate));
      if (matchIndex !== -1) {
        fuzzyEdits += 1;
      }
    }
    if (matchIndex === -1) {
      return null;
    }
    used.add(matchIndex);
  }

  return fuzzyEdits;
}

function makeMatch(company, tier, reason, field, fuzzyEdits = 0) {
  return { company, tier, reason, field, fuzzyEdits };
}

function sortResults(results) {
  return results.sort((left, right) =>
    left.tier - right.tier ||
    left.fuzzyEdits - right.fuzzyEdits ||
    left.company.company_number.localeCompare(right.company.company_number));
}

function applyFilters(companies, filters) {
  const states = new Set(filters.states ?? []);
  const statuses = new Set(filters.statuses ?? []);
  return companies.filter((company) =>
    (states.size === 0 || states.has(company.state)) &&
    (statuses.size === 0 || statuses.has(company.status)));
}

function explanationFor(tier, field) {
  if (tier === 0) return 'Exact company number';
  if (tier === 1) return 'Exact current name';
  if (tier === 2) return 'Previous name';
  if (tier === 3) return 'Matched after formatting';
  if (tier === 4) return 'Previous name (formatting normalized)';
  if (tier === 5) return field === 'old_name' ? 'Previous name prefix' : 'Name prefix';
  if (tier === 6) return field === 'old_name' ? 'Previous name contains these words' : 'Name contains these words';
  if (tier === 9) return field === 'old_name' ? 'Possible spelling match in previous name' : 'Possible spelling match';
  return 'Similar company name';
}

function resultState(results, query, hasFilters) {
  if (results.length > 0) return 'results';
  if (!query.trim() && hasFilters) return 'no-results-filtered';
  if (!query.trim()) return 'prompt';
  if (!tokenizeName(query).length && !/\d/.test(query)) return 'invalid-query';
  return 'no-results';
}

export function searchCompanies(companies, query, filters = {}) {
  if (!Array.isArray(companies) || typeof query !== 'string') {
    throw new TypeError('searchCompanies expects a company array and string query');
  }

  const filteredCompanies = applyFilters(companies, filters);
  const hasFilters = (filters.states?.length ?? 0) > 0 || (filters.statuses?.length ?? 0) > 0;
  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    const results = hasFilters
      ? filteredCompanies.slice(0, filters.limit ?? DEFAULT_BROWSE_LIMIT)
        .map((company) => makeMatch(company, 8, 'Filtered company', 'filter'))
      : [];
    return { query, results, total: hasFilters ? filteredCompanies.length : 0, state: resultState(results, query, hasFilters) };
  }

  if (trimmedQuery.length > 128) {
    return { query, results: [], total: 0, state: 'query-too-long' };
  }

  const idQuery = normalizeCompanyNumber(trimmedQuery);
  if (COMPANY_NUMBER_QUERY.test(trimmedQuery) && /\d/.test(trimmedQuery)) {
    const numberResults = filteredCompanies
      .filter((company) => {
        const number = normalizeCompanyNumber(company.company_number);
        return number === idQuery ||
          (idQuery.length >= MIN_PARTIAL_NUMBER_LENGTH && number.startsWith(idQuery));
      })
      .map((company) => makeMatch(
        company,
        normalizeCompanyNumber(company.company_number) === idQuery ? 0 : 0,
        normalizeCompanyNumber(company.company_number) === idQuery
          ? 'Exact company number'
          : 'Partial company number',
        'company_number',
      ));
    const results = sortResults(numberResults);
    return { query, results, total: results.length, state: resultState(results, query, hasFilters) };
  }

  const queryName = normalizeName(trimmedQuery);
  const queryTokens = queryName.split(' ').filter(Boolean);
  if (queryTokens.length === 0) {
    return { query, results: [], total: 0, state: 'invalid-query' };
  }
  if (queryTokens.length === 1 && queryTokens[0].length < 2) {
    return { query, results: [], total: 0, state: 'short-query' };
  }

  const rawName = (value) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
  const currentName = (company) => normalizeName(company.name);
  const oldName = (company) => normalizeName(company.old_name ?? '');
  const exactTiers = [
    (company) => rawName(company.name) === rawName(trimmedQuery)
      ? makeMatch(company, 1, explanationFor(1), 'name')
      : null,
    (company) => company.old_name && rawName(company.old_name) === rawName(trimmedQuery)
      ? makeMatch(company, 2, explanationFor(2), 'old_name')
      : null,
    (company) => currentName(company) === queryName
      ? makeMatch(company, 3, explanationFor(3), 'name')
      : null,
    (company) => oldName(company) && oldName(company) === queryName
      ? makeMatch(company, 4, explanationFor(4), 'old_name')
      : null,
  ];
  const prefixTiers = [
    (company) => currentName(company).startsWith(`${queryName} `)
      ? makeMatch(company, 5, explanationFor(5, 'name'), 'name')
      : null,
    (company) => oldName(company).startsWith(`${queryName} `)
      ? makeMatch(company, 6, explanationFor(5, 'old_name'), 'old_name')
      : null,
  ];
  const tokenTiers = [
    (company) => queryTokens.length >= 2 &&
      matchingTokenCount(queryTokens, tokenizeName(currentName(company)), false) === 0
      ? makeMatch(company, 7, explanationFor(6, 'name'), 'name')
      : null,
    (company) => queryTokens.length >= 2 &&
      matchingTokenCount(queryTokens, tokenizeName(oldName(company)), false) === 0
      ? makeMatch(company, 8, explanationFor(6, 'old_name'), 'old_name')
      : null,
  ];

  let matches = exactTiers.flatMap((matchTier) =>
    filteredCompanies.map(matchTier).filter(Boolean));

  if (matches.length === 0) {
    matches = prefixTiers.flatMap((matchTier) =>
      filteredCompanies.map(matchTier).filter(Boolean));
  }

  const compactQuery = queryName.replaceAll(' ', '');
  if (matches.length === 0 && compactQuery.length >= MIN_COMPACT_QUERY_LENGTH) {
    const compactMatches = filteredCompanies.flatMap((company) => {
      if (compactName(company.name).startsWith(compactQuery)) {
        return [makeMatch(company, 5, explanationFor(5, 'name'), 'name')];
      }
      if (company.old_name && compactName(company.old_name).startsWith(compactQuery)) {
        return [makeMatch(company, 6, explanationFor(5, 'old_name'), 'old_name')];
      }
      return [];
    });
    matches = compactMatches;
  }

  if (matches.length === 0) {
    matches = tokenTiers.flatMap((matchTier) =>
      filteredCompanies.map(matchTier).filter(Boolean));
  }

  if (matches.length === 0 && queryTokens.some((token) => token.length >= MIN_FUZZY_QUERY_LENGTH)) {
    for (const [field, getName, tier] of [
      ['name', currentName, 9],
      ['old_name', oldName, 10],
    ]) {
      matches.push(...filteredCompanies.flatMap((company) => {
        const candidateTokens = tokenizeName(getName(company));
        if (candidateTokens.length !== queryTokens.length) {
          return [];
        }
        const edits = matchingTokenCount(queryTokens, candidateTokens, true);
        return edits === null || edits === 0
          ? []
          : [makeMatch(company, tier, explanationFor(9, field), field, edits)];
      }));
    }
  }

  const bestByCompanyNumber = new Map();
  for (const match of sortResults(matches)) {
    const previous = bestByCompanyNumber.get(match.company.company_number);
    if (!previous || match.tier < previous.tier) {
      bestByCompanyNumber.set(match.company.company_number, match);
    }
  }
  const results = sortResults([...bestByCompanyNumber.values()]);
  const state = results.length
    ? 'results'
    : queryTokens.length === 1 && queryTokens[0].length < MIN_FUZZY_QUERY_LENGTH
      ? 'short-query'
      : resultState(results, query, hasFilters);
  return {
    query,
    results,
    total: results.length,
    state,
  };
}

export { editDistanceAtMostOne };
