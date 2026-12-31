const LEGAL_SUFFIX_TOKENS = new Set(['private', 'limited', 'pvt', 'ltd', 'llp']);

export function tokenizeName(value) {
  if (typeof value !== 'string') {
    return [];
  }

  const normalized = value.normalize('NFKC').toLocaleLowerCase('en-US');
  return normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function normalizeName(value) {
  const tokens = tokenizeName(value);
  const length = tokens.length;

  if (length >= 2 && tokens[length - 2] === 'pvt' && tokens[length - 1] === 'ltd') {
    tokens.splice(length - 2, 2, 'private', 'limited');
  } else if (length >= 2 && tokens[length - 2] === 'private' && tokens[length - 1] === 'limited') {
    tokens.splice(length - 2, 2, 'private', 'limited');
  } else if (length > 0 && tokens[length - 1] === 'ltd') {
    tokens[length - 1] = 'limited';
  }

  return tokens.join(' ');
}

export function compactName(value) {
  return normalizeName(value).replaceAll(' ', '');
}

export function isLegalSuffixToken(token) {
  return LEGAL_SUFFIX_TOKENS.has(token);
}

export function normalizeCompanyNumber(value) {
  return typeof value === 'string'
    ? value.normalize('NFKC').toUpperCase().replace(/[\s-]/g, '')
    : '';
}
