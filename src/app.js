import './styles.css';
import { searchCompanies } from './search.js';

const STATES = [
  'Delhi', 'Gujarat', 'Karnataka', 'Kerala', 'Maharashtra',
  'Rajasthan', 'Tamil Nadu', 'Telangana', 'Uttar Pradesh', 'West Bengal',
];
const STATUSES = ['Active', 'Amalgamated', 'Strike Off', 'Under Liquidation'];
const PAGE_SIZE = 20;

const elements = {
  form: document.querySelector('#search-form'),
  input: document.querySelector('#search-input'),
  clearQuery: document.querySelector('#clear-query'),
  stateFilter: document.querySelector('#state-filter'),
  statusFilter: document.querySelector('#status-filter'),
  clearFilters: document.querySelector('#clear-filters'),
  chips: document.querySelector('#active-filters'),
  count: document.querySelector('#result-count'),
  feedback: document.querySelector('#feedback'),
  results: document.querySelector('#results'),
  showMore: document.querySelector('#show-more'),
  connection: document.querySelector('#connection-state'),
};

const selected = { states: new Set(), statuses: new Set() };
let companies = [];
let visibleCount = PAGE_SIZE;
let dataError = null;

function create(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderFilter(container, key, title, options) {
  const details = create('details', 'filter-menu');
  const summary = create('summary', '', title);
  summary.setAttribute('aria-label', `${title} filter`);
  const optionList = create('div', 'filter-options');
  optionList.setAttribute('role', 'group');
  optionList.setAttribute('aria-label', `${title} options`);

  for (const option of options) {
    const label = create('label', 'filter-option');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = option;
    checkbox.checked = selected[key].has(option);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selected[key].add(option);
      else selected[key].delete(option);
      visibleCount = PAGE_SIZE;
      render();
    });
    label.append(checkbox, create('span', '', option));
    optionList.append(label);
  }

  details.append(summary, optionList);
  container.replaceChildren(details);
}

function renderFilterControls() {
  renderFilter(elements.stateFilter, 'states', 'State', STATES);
  renderFilter(elements.statusFilter, 'statuses', 'Status', STATUSES);
  const hasFilters = selected.states.size + selected.statuses.size > 0;
  elements.clearFilters.hidden = !hasFilters;
  elements.chips.replaceChildren();

  for (const key of ['states', 'statuses']) {
    for (const value of selected[key]) {
      const chip = create('span', 'filter-chip', `${key === 'states' ? 'State' : 'Status'}: ${value}`);
      const remove = create('button', '', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${key === 'states' ? 'state' : 'status'} filter ${value}`);
      remove.addEventListener('click', () => {
        selected[key].delete(value);
        visibleCount = PAGE_SIZE;
        render();
      });
      chip.append(remove);
      elements.chips.append(chip);
    }
  }
}

function makeMessage(title, message, { error = false, actionLabel, onAction } = {}) {
  const card = create('div', `message-card${error ? ' error' : ''}`);
  card.append(create('strong', '', title), create('p', '', message));
  if (actionLabel && onAction) {
    const action = create('button', 'text-button inline-action', actionLabel);
    action.type = 'button';
    action.addEventListener('click', onAction);
    card.append(action);
  }
  return card;
}

function formatDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function makeResultCard(result) {
  const company = result.company;
  const article = create('article', 'result-card');
  const topline = create('div', 'result-topline');
  const title = create('h3', '', company.name);
  title.id = `company-${company.company_number}`;
  const reason = create('span', 'match-reason', result.reason);
  topline.append(title, reason);
  article.append(topline);

  if (company.old_name) {
    article.append(create('p', 'previous-name', `Previous name: ${company.old_name}`));
  }

  const mainMeta = create('div', 'meta-main');
  const id = create('span', 'company-number', company.company_number);
  const copy = create('button', 'copy-button', 'Copy number');
  copy.type = 'button';
  copy.setAttribute('aria-label', `Copy company number ${company.company_number}`);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(company.company_number);
      copy.textContent = 'Copied';
      window.setTimeout(() => { copy.textContent = 'Copy number'; }, 1400);
    } catch {
      copy.textContent = 'Select number to copy';
      window.setTimeout(() => { copy.textContent = 'Copy number'; }, 1800);
    }
  });
  const numberGroup = create('span', 'number-group');
  numberGroup.append(id, document.createTextNode(' '), copy);
  const state = create('span', '', company.state);
  const statusClass = company.status.toLocaleLowerCase('en-US').replaceAll(' ', '-');
  const status = create('span', `status-label status-${statusClass}`, company.status);
  mainMeta.append(numberGroup, state, status);
  article.append(mainMeta);

  const secondary = create('div', 'meta-secondary');
  secondary.append(
    create('span', '', `Incorporated ${formatDate(company.incorporated)}`),
    create('span', '', `Paid-up capital ₹${Number(company.paid_up_capital_inr).toLocaleString('en-IN')}`),
  );
  article.append(secondary);
  return article;
}

function getFeedback(result) {
  if (result.state === 'prompt') {
    return makeMessage('Search company records', 'Enter a company name, previous name, or company number. Apply a State or Status filter to browse a smaller set.');
  }
  if (result.state === 'short-query') {
    return makeMessage('Add a little more detail', 'Type at least two characters to search. Typo-tolerant matching needs a longer company-name word.');
  }
  if (result.state === 'invalid-query') {
    return makeMessage('Enter a company name or number', 'The search needs letters or a company number. Remove punctuation-only characters and try again.');
  }
  if (result.state === 'query-too-long') {
    return makeMessage('Search is too long', 'Shorten the query to 128 characters or fewer. The input was not truncated.');
  }
  if (result.state === 'no-results-filtered') {
    return makeMessage('No companies match these filters', 'Remove one or more State or Status filters, or clear all filters to try again.', {
      actionLabel: 'Clear filters',
      onAction: clearFilters,
    });
  }
  if (result.state === 'no-results') {
    return makeMessage('No matching company found', 'Try a shorter distinctive part of the name, check Private Limited/Ltd spelling, search by company number, or remove filters.');
  }
  if (result.total > result.results.length) {
    return makeMessage('Showing a smaller set', `Showing ${result.results.length} of ${result.total} matches. Use a more specific name or filters to narrow the results.`);
  }
  return null;
}

function render() {
  renderFilterControls();
  elements.clearQuery.hidden = elements.input.value.length === 0;
  if (dataError) {
    elements.count.textContent = '';
    elements.feedback.replaceChildren(makeMessage(
      'Company data could not be loaded',
      'Check your connection and try loading the dataset again.',
      { error: true, actionLabel: 'Retry loading data', onAction: loadCompanies },
    ));
    elements.results.replaceChildren();
    elements.showMore.hidden = true;
    return;
  }

  const result = searchCompanies(companies, elements.input.value, {
    states: [...selected.states],
    statuses: [...selected.statuses],
    limit: visibleCount,
  });
  elements.count.textContent = result.total
    ? `${result.total.toLocaleString('en-IN')} ${result.total === 1 ? 'company' : 'companies'}`
    : '';
  const feedback = getFeedback(result);
  elements.feedback.replaceChildren();
  if (feedback) elements.feedback.append(feedback);

  const visible = result.results.slice(0, visibleCount);
  elements.results.replaceChildren(...visible.map(makeResultCard));
  elements.showMore.hidden = result.total <= visible.length;
  elements.showMore.textContent = `Show ${Math.min(PAGE_SIZE, result.total - visible.length)} more companies`;
}

function clearFilters() {
  selected.states.clear();
  selected.statuses.clear();
  visibleCount = PAGE_SIZE;
  render();
}

async function loadCompanies() {
  dataError = null;
  elements.connection.textContent = 'Loading company data…';
  elements.feedback.replaceChildren(makeMessage('Loading company records', 'The local search index is being prepared.'));
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}companies.json`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Dataset request failed (${response.status})`);
    const payload = await response.json();
    if (!Array.isArray(payload) || payload.length !== 600 ||
        payload.some((company) => !company.company_number || !company.name)) {
      throw new Error('Dataset shape or record count is invalid');
    }
    companies = payload;
    elements.connection.textContent = navigator.onLine
      ? `${companies.length} records available`
      : 'Offline — saved records remain available';
    render();
  } catch (error) {
    dataError = error;
    elements.connection.textContent = 'Company data unavailable';
    render();
    console.error('FileSure could not load company data:', error);
  }
}

elements.form.addEventListener('submit', (event) => event.preventDefault());
elements.input.addEventListener('input', () => {
  visibleCount = PAGE_SIZE;
  render();
});
elements.clearQuery.addEventListener('click', () => {
  elements.input.value = '';
  elements.input.focus();
  visibleCount = PAGE_SIZE;
  render();
});
elements.clearFilters.addEventListener('click', clearFilters);
elements.showMore.addEventListener('click', () => {
  visibleCount += PAGE_SIZE;
  render();
});
window.addEventListener('online', () => {
  elements.connection.textContent = `${companies.length} records available`;
});
window.addEventListener('offline', () => {
  elements.connection.textContent = 'Offline — saved records remain available';
});

renderFilterControls();
loadCompanies();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
      .catch((error) => console.error('FileSure offline support could not be enabled:', error));
  });
}
