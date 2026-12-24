/* App shell: hash routing between pages and wiring of services into views.
   Business rules live in src/domain (pure, tested); data access lives in src/services. */
import { $, $$ } from './views/ui.js';
import { createLocalCandidateStore } from './services/candidates/local.js';
import { mountAudience } from './views/audience.js';
import { mountBuilder } from './views/builder.js';

const PAGES = { audience: 'Audience', builder: 'Campaign builder', history: 'Campaign history' };
const store = createLocalCandidateStore(localStorage);
const audience = mountAudience({ store, storage: localStorage, onCreateCampaign: () => { location.hash = '#builder'; } });
const builder = mountBuilder({ store, storage: localStorage });

function route() {
  const page = Object.hasOwn(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'audience';
  $$('.page').forEach(s => { s.hidden = s.dataset.view !== page; });
  $$('[data-page]').forEach(a => a.toggleAttribute('aria-current', a.dataset.page === page));
  $('#pageTitle').textContent = PAGES[page];
  document.title = `${PAGES[page]} · Azisly MIS Campaigns`;
  if (page === 'builder') builder.render();
  if (page === 'audience') audience.reload();
}

window.addEventListener('hashchange', route);
route();
