/* App shell: hash routing between pages and wiring of services into views.
   Business rules live in src/domain (pure, tested); data access lives in src/services. */
import { createFixtureSource } from './services/candidates/index.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const PAGES = { audience: 'Audience', builder: 'Campaign builder', history: 'Campaign history' };
const source = createFixtureSource();

function route() {
  const page = Object.hasOwn(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'audience';
  $$('.page').forEach(s => { s.hidden = s.dataset.view !== page; });
  $$('[data-page]').forEach(a => a.toggleAttribute('aria-current', a.dataset.page === page));
  $('#pageTitle').textContent = PAGES[page];
  document.title = `${PAGES[page]} · Azisly MIS Campaigns`;
}

async function boot() {
  window.addEventListener('hashchange', route);
  route();
  const candidates = await source.listAll();
  $('#sourceInfo').textContent = `${candidates.length} Candidates loaded from: ${source.label}.`;
}

boot().catch(err => {
  console.error(err);
  $('#sourceInfo').textContent = 'Could not load Candidates.';
});
